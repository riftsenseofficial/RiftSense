"""Personal memory in Qdrant: each player's own mistakes from their games.

Isolation: all players share one collection, partitioned by a `user_id`
payload field indexed as a Qdrant tenant key (Qdrant's recommended
multitenancy setup). Code never touches the collection directly; it goes
through `PlayerMemory`, which is bound to one user_id and adds that
user_id filter to every read, write and delete. A player can therefore
only ever see or remove their own entries.

Embeddings: Faza 1 ships a dependency-free hashing embedder so the whole
stack runs offline. It's behind the `Embedder` protocol, so a real
embedding model can replace it later without touching this API (the
collection must be recreated if the vector size changes).
"""

import hashlib
import logging
import math
import re
import uuid
from datetime import UTC, datetime, timedelta
from typing import Protocol

from qdrant_client import AsyncQdrantClient, models

from app.schemas import MistakeIn, MistakeOut

log = logging.getLogger(__name__)
SCROLL_PAGE = 256
MAX_POINTS = 5_000
_TOKEN = re.compile(r"[\w']+", re.UNICODE)


class Embedder(Protocol):
    dim: int

    def embed(self, text: str) -> list[float]: ...


class HashingEmbedder:
    """Feature-hashing bag of words + bigrams, L2-normalised."""

    def __init__(self, dim: int = 256) -> None:
        self.dim = dim

    def embed(self, text: str) -> list[float]:
        tokens = _TOKEN.findall(text.lower())
        features = tokens + [f"{a} {b}" for a, b in zip(tokens, tokens[1:])]
        vec = [0.0] * self.dim
        for f in features:
            h = int.from_bytes(hashlib.blake2b(f.encode(), digest_size=8).digest(), "big")
            vec[h % self.dim] += 1.0 if (h >> 63) & 1 else -1.0
        norm = math.sqrt(sum(v * v for v in vec))
        if norm == 0:
            vec[0] = 1.0  # Qdrant rejects all-zero vectors for cosine
            return vec
        return [v / norm for v in vec]


_last_created = datetime.min.replace(tzinfo=UTC)


def _created_now() -> datetime:
    """Now, but always later than the previous answer: the Windows clock can stand still between two saves,
    and "newest first" would then be decided by chance."""
    global _last_created
    _last_created = max(datetime.now(UTC), _last_created + timedelta(microseconds=1))
    return _last_created


class PlayerMemoryStore:
    def __init__(self, client: AsyncQdrantClient, collection: str, embedder: Embedder) -> None:
        self.client = client
        self.collection = collection
        self.embedder = embedder

    async def ensure_collection(self) -> None:
        if await self.client.collection_exists(self.collection):
            return
        await self.client.create_collection(
            self.collection,
            vectors_config=models.VectorParams(size=self.embedder.dim, distance=models.Distance.COSINE),
        )
        await self.client.create_payload_index(
            self.collection,
            field_name="user_id",
            field_schema=models.KeywordIndexParams(type=models.KeywordIndexType.KEYWORD, is_tenant=True),
        )

    def for_player(self, user_id: uuid.UUID) -> "PlayerMemory":
        return PlayerMemory(self, user_id)


class PlayerMemory:
    def __init__(self, store: PlayerMemoryStore, user_id: uuid.UUID) -> None:
        self._store = store
        self.user_id = str(user_id)

    def _scope(self, *extra: models.Condition) -> models.Filter:
        return models.Filter(
            must=[models.FieldCondition(key="user_id", match=models.MatchValue(value=self.user_id)), *extra]
        )

    async def add_mistake(self, mistake: MistakeIn, *, point_id: str | None = None) -> MistakeOut:
        """Store a mistake. Pass a deterministic point_id to make re-runs overwrite instead of duplicate."""
        point_id = point_id or str(uuid.uuid4())
        created_at = _created_now()
        payload = {**mistake.model_dump(), "user_id": self.user_id, "created_at": created_at.isoformat()}
        await self._store.client.upsert(
            self._store.collection,
            points=[models.PointStruct(id=point_id, vector=self._store.embedder.embed(mistake.text), payload=payload)],
        )
        return MistakeOut(id=point_id, created_at=created_at, **mistake.model_dump())

    async def search(self, query: str, *, limit: int = 5, champion: str | None = None,
                     mode: str | None = None) -> list[MistakeOut]:
        """Nearest past mistakes. With `mode`, only mistakes from games of that mode (mistakes saved
        before modes were recorded count as Summoner's Rift): an ARAM reminder about dragons is noise."""
        extra = [models.FieldCondition(key="champion", match=models.MatchValue(value=champion))] if champion else []
        res = await self._store.client.query_points(
            self._store.collection,
            query=self._store.embedder.embed(query),
            query_filter=self._scope(*extra),
            limit=limit * 4 if mode else limit,
            with_payload=True,
        )
        out = [_to_out(p.id, p.payload, p.score) for p in res.points]
        if mode:
            out = [m for m in out if (m.mode or "summoners_rift") == mode][:limit]
        return out

    async def recent(self, *, limit: int = 20) -> list[MistakeOut]:
        """Newest first. Qdrant pages by point id, which says nothing about time, so all of the player's points
        are read before the cut (three per game, a few hundred bytes each)."""
        items, offset = [], None
        while True:
            points, offset = await self._store.client.scroll(
                self._store.collection, scroll_filter=self._scope(), limit=SCROLL_PAGE, offset=offset, with_payload=True
            )
            items += [_to_out(p.id, p.payload) for p in points]
            if offset is None or len(items) >= MAX_POINTS:
                break
        items.sort(key=lambda m: m.created_at, reverse=True)
        return items[:limit]

    async def delete_all(self) -> None:
        await self._store.client.delete(
            self._store.collection, points_selector=models.FilterSelector(filter=self._scope())
        )


async def reminders(memory: PlayerMemory, query: str, *, limit: int, champion: str, mode: str) -> list[MistakeOut]:
    """search() for places where a remembered mistake is an extra: while Qdrant is down there is none."""
    try:
        return await memory.search(query, limit=limit, champion=champion, mode=mode)
    except Exception as exc:  # noqa: BLE001
        log.warning("player memory unavailable (%s)", type(exc).__name__)
        return []


def _to_out(point_id, payload: dict, score: float | None = None) -> MistakeOut:
    data = {k: v for k, v in payload.items() if k != "user_id"}
    return MistakeOut(id=str(point_id), score=score, **data)


class NullMemoryStore:
    """Stand-in while Qdrant is not connected (QDRANT_URL empty or unreachable at startup).

    The coach keeps working: nothing is remembered, searches come back empty.
    """

    async def ensure_collection(self) -> None:
        return None

    def for_player(self, user_id: uuid.UUID) -> "NullPlayerMemory":
        return NullPlayerMemory(user_id)


class NullPlayerMemory:
    def __init__(self, user_id: uuid.UUID) -> None:
        self.user_id = str(user_id)

    async def add_mistake(self, mistake: MistakeIn, *, point_id: str | None = None) -> MistakeOut:
        return MistakeOut(id=point_id or str(uuid.uuid4()), created_at=datetime.now(UTC), **mistake.model_dump())

    async def search(self, query: str, *, limit: int = 5, champion: str | None = None,
                     mode: str | None = None) -> list[MistakeOut]:
        return []

    async def recent(self, *, limit: int = 20) -> list[MistakeOut]:
        return []

    async def delete_all(self) -> None:
        return None
