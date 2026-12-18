"""Curated macro / micro lessons: the Coach's "textbook".

Our data (knowledge.py) says WHAT happened and HOW OFTEN; these lessons say WHY it matters and
WHAT TO PRACTISE. They are written by hand, reviewed, and deliberately contain no numbers:
timers, win rates and gold values change every patch, so every number the Coach shows comes
from our data, never from this file (a test enforces it). Because they carry no numbers they
are also safe to hand to Gemini as context: `grounded()` has nothing to object to.

Where a lesson may be shown (Riot's third-party rules): champ select, loading screen, death
screen and post-game. Never as an in-game notification: these are conclusions and advice,
which Riot does not allow during live gameplay.

`categories` link a lesson to the mistake categories post-game finds
(deaths, objective, farming, vision, build), so a recurring mistake gets the lesson that fixes it.
`tags` link it to measured facts: early / late (scaling), hard_matchup / easy_matchup.
"""

from __future__ import annotations

from pydantic import BaseModel

PHASES = ("champ_select", "loading", "death", "postgame")
ROLES = ("TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY")
CATEGORIES = ("deaths", "objective", "farming", "vision", "build")

PRE = ("champ_select", "loading")
POST = ("death", "postgame")
ALL = PHASES


class Lesson(BaseModel):
    id: str
    topic: str  # wave | trading | recall | vision | objectives | rotation | teamfight | tracking | farming | build | mindset
    kind: str  # macro | micro
    title: str
    text: str
    roles: list[str] = []  # empty = every role
    categories: list[str] = []
    tags: list[str] = []
    phases: list[str] = list(ALL)


def _l(id, topic, kind, title, text, roles=(), categories=(), tags=(), phases=ALL) -> Lesson:
    return Lesson(id=id, topic=topic, kind=kind, title=title, text=text, roles=list(roles),
                  categories=list(categories), tags=list(tags), phases=list(phases))


LESSONS: list[Lesson] = [
    # ---- wave management --------------------------------------------------
    _l("wave-freeze", "wave", "micro", "Freeze kod svog tornja",
       "Kada je talas blizu tvog tornja, a ti si jači ili protivnik nema backup, zadrži talas tu: last-hituj i ne guraj. "
       "Protivnik mora da se izloži da bi farmao, a tvoj jungler ima kratak put do njega.",
       roles=("TOP", "MIDDLE", "BOTTOM"), categories=("farming", "deaths"), tags=("hard_matchup",)),
    _l("wave-slow-push", "wave", "micro", "Spori push prije objektiva ili backa",
       "Ubij samo caster miniona iz protivničkog talasa i pusti da tvoj talas raste. Veliki talas udara u toranj "
       "dok ti radiš nešto drugo: back, objektiv ili rotaciju, a protivnik bira između farme i tornja.",
       roles=("TOP", "MIDDLE", "BOTTOM"), categories=("farming", "objective")),
    _l("wave-crash-recall", "wave", "macro", "Prvo gurni talas, pa back",
       "Prije povratka u bazu brzo očisti talas u protivnički toranj. Tako gubiš najmanje miniona i iskustva, "
       "a protivnik ne može da te čeka sa freeze-om kad se vratiš.",
       categories=("farming", "deaths"), phases=ALL),
    _l("wave-dont-push-blind", "wave", "micro", "Ne guraj bez informacije",
       "Kad ne vidiš protivničkog junglera, a talas ti je kod njihovog tornja, ti si mamac. Guraj samo kad znaš "
       "gdje je jungler ili kad imaš ward na putu kojim bi došao.",
       roles=("TOP", "MIDDLE", "BOTTOM"), categories=("deaths", "vision")),
    _l("wave-side-lane", "wave", "macro", "Sporedna linija u kasnoj igri",
       "U kasnoj igri drži talase na sporednim linijama gurnute prema protivniku prije nego što tim krene na objektiv. "
       "Ne idi sam duboko na sporednu liniju kad je ključni objektiv uskoro: tim ostaje bez tebe.",
       categories=("objective", "deaths"), tags=("late",)),

    # ---- trading / laning micro ------------------------------------------
    _l("trade-cooldown", "trading", "micro", "Razmjena kad protivnik potroši sposobnost",
       "Najbolji trenutak za napad je kada protivnik iskoristi svoju glavnu sposobnost na minione ili promaši. "
       "Napadni, iskoristi svoju kombinaciju i povuci se prije nego što mu se sposobnost vrati.",
       roles=("TOP", "MIDDLE", "BOTTOM", "UTILITY"), tags=("easy_matchup",), phases=PRE),
    _l("trade-minion-aggro", "trading", "micro", "Pazi na agresiju miniona",
       "Kad napadneš protivničkog šampiona, njegovi minioni u blizini napadaju tebe. Razmjenjuj kada je talas mali "
       "ili kada je njegov talas već na tvojoj strani, inače gubiš razmjenu i kad pogodiš sve.",
       roles=("TOP", "MIDDLE", "BOTTOM", "UTILITY"), categories=("deaths",), phases=PRE),
    _l("trade-level-spike", "trading", "micro", "Prednost nivoa",
       "Ko prvi dobije novi nivo, posebno nivo sa ultimate sposobnošću, kratko je jači. Prati ko je bliže novom nivou "
       "i napadni tada, ili se povuci kad protivnik dobija nivo prije tebe.",
       roles=("TOP", "MIDDLE", "BOTTOM", "UTILITY"), tags=("early", "easy_matchup"), phases=PRE),
    _l("trade-hard-matchup", "trading", "micro", "Težak meč: igraj za farmu, ne za kill",
       "U teškom meču cilj je izaći iz lane faze bez velikog zaostatka. Farmaj ispod tornja, ne ulazi u razmjene "
       "koje protivnik bira i traži pomoć junglera tek kad protivnik pretjera.",
       categories=("deaths", "farming"), tags=("hard_matchup",), phases=PRE),
    _l("trade-easy-matchup", "trading", "micro", "Lak meč: pretvori prednost u nešto trajno",
       "Prednost u lane-u vrijedi samo kad je pretvoriš u toranj, objektiv ili prednost u zlatu. Kad protivnik ode "
       "u bazu, gurni talas i pomozi timu, umjesto da čekaš sam na liniji.",
       tags=("easy_matchup",), categories=("objective",), phases=PRE),

    # ---- recall / tempo --------------------------------------------------
    _l("recall-timing", "recall", "macro", "Back u pravom trenutku",
       "Idi u bazu kad imaš zlata za komponentu koja ti mijenja razmjenu, kad ti je talas gurnut i kad je malo zdravlja. "
       "Loš back je onaj zbog kog propustiš objektiv ili veliki talas.",
       categories=("farming", "objective", "build")),
    _l("recall-before-objective", "recall", "macro", "Back prije objektiva, ne tokom",
       "Kad se objektiv bliži, idi u bazu ranije da bi se vratio pun i sa kupljenim stvarima. Ko ide u bazu dok "
       "objektiv počinje, ostavlja tim u manjini.",
       categories=("objective", "deaths")),
    _l("recall-low-hp", "recall", "micro", "Malo zdravlja, mnogo rizika",
       "Sa malo zdravlja ostajanje radi još jednog talasa najčešće se završava smrću i većim gubitkom nego što taj "
       "talas vrijedi. Back je skoro uvijek jeftiniji od smrti.",
       categories=("deaths",), phases=POST),

    # ---- vision ----------------------------------------------------------
    _l("vision-control-ward", "vision", "macro", "Control Ward na svakom povratku",
       "Kupi Control Ward kad god ideš u bazu i postavi ga na ulaz u river ili u jungle pored objektiva. "
       "Jedan ward koji dugo živi vrijedi više od mnogo wardova koje odmah ubiju.",
       categories=("vision",)),
    _l("vision-before-objective", "vision", "macro", "Vision prije objektiva",
       "Postavi wardove oko objektiva i očisti protivničke prije nego što objektiv postane aktivan. Tim koji vidi "
       "ulaze bira borbu, a tim koji ne vidi ulazi naslijepo.",
       categories=("vision", "objective")),
    _l("vision-sweeper", "vision", "macro", "Čišćenje wardova",
       "Kad tvoj tim planira objektiv ili napad iz jungle-a, uzmi Oracle Lens i očisti protivničke wardove na putu. "
       "Bez njihovih wardova protivnik ne zna gdje ste.",
       roles=("JUNGLE", "UTILITY"), categories=("vision", "objective")),
    _l("vision-lane-ward", "vision", "micro", "Ward na liniji štiti od ganka",
       "Postavi ward na put kojim protivnički jungler dolazi do tvoje linije, posebno kad guraš. Ward ne služi da "
       "bude negdje, nego da te upozori na pravog čovjeka u pravo vrijeme.",
       roles=("TOP", "MIDDLE", "BOTTOM", "UTILITY"), categories=("vision", "deaths")),
    _l("vision-deep-support", "vision", "macro", "Support: dublji vision kad je bot linija sigurna",
       "Kad je bot talas gurnut i bezbjedan, support može da postavi ward dublje u protivnički jungle. Taj ward "
       "otkriva junglera i daje cijelom timu informaciju.",
       roles=("UTILITY",), categories=("vision",)),

    # ---- objectives ------------------------------------------------------
    _l("obj-priority", "objectives", "macro", "Prioritet linija prije objektiva",
       "Objektiv uzima tim čije linije su gurnute: oni stižu prvi, a protivnici moraju da biraju između farme i borbe. "
       "Prije objektiva gurni svoj talas.",
       categories=("objective",)),
    _l("obj-no-death-before", "objectives", "macro", "Ne umiri prije objektiva",
       "Smrt neposredno prije objektiva najčešće znači da ga protivnik uzima bez borbe. Kad je objektiv blizu, igraj "
       "sigurnije nego inače: tvoje prisustvo je vrijednije od jednog talasa.",
       categories=("objective", "deaths"), phases=ALL),
    _l("obj-trade", "objectives", "macro", "Razmjena objektiva",
       "Kad protivnik uzima objektiv koji ne možeš da braniš, uzmi nešto drugo na suprotnoj strani mape: toranj, "
       "drugi objektiv ili jungle kampove. Nemoj samo gledati kako ga uzimaju.",
       categories=("objective",)),
    _l("obj-smite", "objectives", "micro", "Smite borba za objektiv",
       "Jungler: prije objektiva drži Smite spreman i ne troši ga na kamp. Ako protivnički jungler ima Smite, pokušaj "
       "da ga primoraš da ga potroši ili da bude daleko od objektiva.",
       roles=("JUNGLE",), categories=("objective",)),

    # ---- jungle tracking (as a lesson, never as an in-game alert) -------------
    _l("track-start", "tracking", "macro", "Praćenje junglera: gdje je počeo",
       "Na početku meča gledaj koja linija kasni na leash i gdje se protivnički jungler pojavi prvi put. Iz toga "
       "se vidi s koje strane je počeo i kojom putanjom ide, pa znaš kada je tvoja linija u opasnosti.",
       tags=(), phases=PRE),
    _l("track-last-seen", "tracking", "macro", "Praćenje junglera: zadnje viđeno mjesto",
       "Kad vidiš protivničkog junglera na jednoj strani mape, druga strana je neko vrijeme sigurnija. Kad ga dugo "
       "nema na mapi, pretpostavi da dolazi prema tebi i igraj kao da je u blizini.",
       categories=("deaths",), phases=ALL),
    _l("track-counter-jungle", "tracking", "macro", "Jungler: igraj suprotno od protivnika",
       "Kad znaš gdje je protivnički jungler, idi na suprotnu stranu mape: uzmi njegove kampove, objektiv ili gank "
       "na drugoj liniji. Tako dobijaš nešto dok on dobija samo ono što je planirao.",
       roles=("JUNGLE",), categories=("objective",), phases=PRE + ("postgame",)),
    _l("track-timers", "tracking", "macro", "Pamti tajmere koje vidiš",
       "Kad vidiš da je objektiv uzet, zapamti vrijeme: tako znaš kada se vraća i možeš da se pripremiš ranije "
       "od protivnika.",
       categories=("objective",), phases=PRE),

    # ---- rotation / map --------------------------------------------------
    _l("rot-after-tower", "rotation", "macro", "Poslije prvog tornja",
       "Kad padne tvoj ili njihov prvi toranj, lane faza je praktično gotova. Grupiši se oko sljedećeg objektiva "
       "ili tornja umjesto da ostaneš na liniji gdje više nema šta da se uzme.",
       roles=("TOP", "MIDDLE", "BOTTOM", "UTILITY"), categories=("objective",)),
    _l("rot-mid-prio", "rotation", "macro", "Mid prio otvara mapu",
       "Mid koji prvi gurne talas može da ide u river i pomogne jungleru ili sporednoj liniji. Ko ima mid prio, bira "
       "gdje se igra.",
       roles=("MIDDLE", "JUNGLE"), categories=("objective",)),
    _l("rot-numbers", "rotation", "macro", "Brojčana prednost",
       "Kad protivnik ima manje ljudi na mapi (neko je mrtav ili u bazi), to je vrijeme za objektiv ili toranj. "
       "Kad je vaš tim u manjini, ne prihvataj borbu, čekaj.",
       categories=("deaths", "objective"), phases=ALL),

    # ---- teamfight -------------------------------------------------------
    _l("tf-position", "teamfight", "micro", "Pozicija u timskoj borbi",
       "Drži se na udaljenosti sa koje radiš štetu, a protivnički engage ne može da te dohvati. Prije borbe pogledaj "
       "ko od njih ima engage i stani iza svog tanka, a ne ispred.",
       roles=("MIDDLE", "BOTTOM"), categories=("deaths",), tags=("late",)),
    _l("tf-first-target", "teamfight", "micro", "Koga napasti",
       "Napadni najbližu metu koju možeš sigurno da dohvatiš, ne onu najvredniju iza tri protivnika. Šteta koju "
       "radiš živ vrijedi više od pokušaja da stigneš do njihovog carry-ja.",
       categories=("deaths",), tags=("late",)),
    _l("tf-engage-wait", "teamfight", "micro", "Ne ulazi prvi bez tima",
       "Ako si engage šampion, pogledaj gdje je tvoj tim prije nego što uđeš. Engage bez praćenja je samo smrt.",
       roles=("TOP", "JUNGLE", "UTILITY"), categories=("deaths",)),

    # ---- farming ---------------------------------------------------------
    _l("farm-lasthit", "farming", "micro", "Last-hit pod tornjem",
       "Pod tornjem: melee minionu treba dva udarca tornja pa tvoj, caster minionu tvoj udarac pa udarac tornja pa "
       "tvoj. Vježbaj u Practice Tool-u dok ne postane automatski.",
       roles=("TOP", "MIDDLE", "BOTTOM"), categories=("farming",)),
    _l("farm-jungle-camps", "farming", "macro", "Jungler: farma između akcija",
       "Kad nema ganka ni objektiva, čisti svoje kampove. Jungler koji samo traži gank zaostaje u nivou i zlatu, a "
       "kampovi su sigurno zlato koje niko ne može da ti uzme.",
       roles=("JUNGLE",), categories=("farming",)),
    _l("farm-late-waves", "farming", "macro", "Talasi u kasnijoj igri",
       "Poslije lane faze uzmi talas koji ti je na putu ka timu. Svaki talas koji pustiš da propadne je zlato "
       "koje fali za sljedeći item.",
       roles=("TOP", "MIDDLE", "BOTTOM", "JUNGLE"), categories=("farming",), tags=("late",)),

    # ---- build -----------------------------------------------------------
    _l("build-adapt", "build", "macro", "Build prema protivniku",
       "Pogledaj od koga dolazi šteta: protiv mnogo fizičke štete armor, protiv magije magic resist, protiv mnogo "
       "liječenja anti-heal. Isti build u svakom meču gubi protiv timova koji ga kažnjavaju.",
       categories=("build",)),
    _l("build-components", "build", "macro", "Komponente prije punog itema",
       "Kad nemaš zlata za cijeli item, kupi komponentu koja ti odmah daje snagu u razmjeni. Back sa zlatom koje "
       "ne potrošiš je izgubljeno vrijeme.",
       categories=("build", "farming")),

    # ---- mindset / champion plan -----------------------------------------
    _l("plan-early", "mindset", "macro", "Tvoj šampion je jak rano",
       "Tvoj šampion pobjeđuje u kraćim partijama: igraj aktivno u prvim minutima, pomozi jungleru oko prvih "
       "objektiva i pokušaj da završiš meč prije nego što protivnik dobije svoje iteme.",
       tags=("early",), phases=PRE),
    _l("plan-late", "mindset", "macro", "Tvoj šampion je jak kasnije",
       "Tvoj šampion pobjeđuje u dužim partijama: ne moraš da dobiješ lane, moraš da ga preživiš. Farmaj, izbjegavaj "
       "rizične borbe rano i čekaj da ti itemi rade posao.",
       tags=("late",), categories=("deaths",), phases=PRE),
    _l("mind-one-goal", "mindset", "macro", "Jedan cilj po meču",
       "Izaberi jednu stvar koju popravljaš ovaj meč, na primjer manje smrti prije objektiva ili Control Ward na "
       "svakom backu. Mali napredak u jednoj stvari traje duže od pokušaja da popraviš sve odjednom.",
       phases=PRE + ("postgame",)),
]

BY_ID = {lesson.id: lesson for lesson in LESSONS}


def pick(*, role: str | None = None, categories: list[str] | tuple = (), tags: list[str] | tuple = (),
         phase: str | None = None, topic: str | None = None, limit: int = 3) -> list[Lesson]:
    """The lessons that fit best: mistake category first, then measured tags, then role-specific ones.

    Deterministic (same input = same lessons) so the Coach doesn't jump around between screens.
    """
    cats, tgs = list(dict.fromkeys(categories)), set(tags)

    def score(lesson: Lesson) -> tuple:
        cat_rank = min((cats.index(c) for c in lesson.categories if c in cats), default=None)
        return (
            0 if cat_rank is None else 10 - cat_rank,
            len(tgs & set(lesson.tags)),
            1 if role and role in lesson.roles else 0,
        )

    out = []
    for lesson in LESSONS:
        if phase and phase not in lesson.phases:
            continue
        if role and lesson.roles and role not in lesson.roles:
            continue
        if topic and lesson.topic != topic:
            continue
        out.append(lesson)
    if cats or tgs:
        out = [lesson for lesson in out if score(lesson)[:2] != (0, 0)] or out
    out.sort(key=score, reverse=True)  # stable: equal scores keep the textbook order
    return out[:limit]


def for_mistake(category: str, role: str | None = None, phase: str = "postgame") -> Lesson | None:
    found = pick(role=role, categories=[category], phase=phase, limit=1)
    return found[0] if found and category in found[0].categories else None
