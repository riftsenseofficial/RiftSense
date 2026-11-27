/**
 * Paywall plan copy (Serbian, latinica). One place for every text on the plan picker and the
 * comparison table. Every feature (and sub-item) can carry `soon: true` -> a small "Uskoro" badge;
 * the item stays visible. Flip a flag to false when that feature ships.
 *
 * VOICE_TWO_WAY_READY: the player talking to the coach (push-to-talk, hold Alt+V in the overlay;
 * backend: "question"/"answer" on /api/v1/coach/live). false -> "Uskoro" on the two-way voice items.
 */
export const VOICE_TWO_WAY_READY = true;

export type PaidTier = 'basic' | 'standard' | 'premium';

/** A short item inside a feature (shown as a chip), e.g. "OTP igrači". */
export interface FeatureItem {
  text: string;
  soon?: boolean;
}

export interface PlanFeature {
  title: string;
  /** one short line under the title */
  detail?: string;
  items?: FeatureItem[];
  soon?: boolean;
  /** "Sve iz … paketa" line: rendered quieter */
  inherit?: boolean;
  /** Premium accent */
  highlight?: boolean;
}

export interface PlanCopy {
  tier: PaidTier;
  name: string;
  /** Used when the backend sends no price_label. */
  fallbackPrice: string;
  tagline: string;
  audience: string;
  badge?: string;
  ribbon?: string;
  features: PlanFeature[];
}

const voiceSoon = !VOICE_TWO_WAY_READY;

export const PLAN_COPY: Record<PaidTier, PlanCopy> = {
  basic: {
    tier: 'basic',
    name: 'Basic',
    fallbackPrice: '4,99 € / mj',
    tagline: 'Post-Game Analyst',
    audience: 'Za igrače koji žele analizu poslije meča, bez pomoći uživo.',
    features: [
      { title: 'Neograničeni Post-Game AI izvještaji', detail: '3 glavne greške iz svakog meča' },
      { title: 'Lična AI Memorija', detail: 'Pamti greške koje ponavljaš' },
      { title: 'Analiza izgubljenog zlata i tempa', soon: true },
    ],
  },
  standard: {
    tier: 'standard',
    name: 'Standard',
    fallbackPrice: '9,99 € / mj',
    tagline: 'In-Game Tactician',
    audience: 'Znaš protivnika prije meča, a savjete dobijaš uživo.',
    badge: 'Najpopularniji',
    features: [
      { title: 'Sve iz Basic paketa', inherit: true },
      {
        title: 'Pre-Game Scouting (na loading ekranu)',
        items: [
          { text: 'OTP igrači' },
          { text: 'Hot streak' },
          { text: 'Lose-streak i tilt', soon: true },
          { text: 'Autofill', soon: true },
          { text: 'Jungle pathing', soon: true },
        ],
      },
      {
        title: 'In-Game Live Kartice (Alt+O)',
        items: [
          { text: 'Tajmeri objektiva' },
          { text: 'Opasnost od ganka', soon: true },
          { text: 'Pametni item build', soon: true },
        ],
      },
    ],
  },
  premium: {
    tier: 'premium',
    name: 'Premium',
    fallbackPrice: '14,99 € / mj',
    tagline: '1-on-1 AI Voice Coach',
    audience: 'Lični AI trener koji ti priča uživo i odgovara na pitanja.',
    ribbon: 'Najjači paket',
    features: [
      { title: 'Sve iz Standard paketa', inherit: true },
      { title: 'Ekskluzivni dvosmjerni AI Voice Coach', detail: 'Push-to-Talk: drži Alt+V i pitaj trenera uživo', highlight: true, soon: voiceSoon },
      { title: 'Duboka Timeline Analitika', detail: 'CS @ 10:00, smrti 45 s prije Zmaja/Barona' },
      { title: 'Personalizovani AI Trening Plan', detail: 'Za tvoj champion pool', soon: true },
    ],
  },
};

export const PLAN_ORDER: PaidTier[] = ['basic', 'standard', 'premium'];

/** Comparison table, grouped into sections. */
export interface CompareRow {
  label: string;
  hint: string;
  tiers: PaidTier[];
  soon?: boolean;
  /** Premium-accent row */
  highlight?: boolean;
}

export interface CompareSection {
  title: string;
  rows: CompareRow[];
}

const ALL: PaidTier[] = ['basic', 'standard', 'premium'];
const STD: PaidTier[] = ['standard', 'premium'];
const PRE: PaidTier[] = ['premium'];

export const COMPARE_SECTIONS: CompareSection[] = [
  {
    title: 'Poslije meča',
    rows: [
      { label: 'Post-Game AI izvještaji', hint: '3 glavne greške iz svakog meča, bez ograničenja broja analiza.', tiers: ALL },
      { label: 'Lična AI Memorija', hint: 'Coach pamti greške koje ponavljaš i podsjeća te na njih.', tiers: ALL },
      { label: 'Analiza izgubljenog zlata i tempa', hint: 'Gdje si izgubio zlato i tempo u odnosu na protivnika.', tiers: ALL, soon: true },
      { label: 'Duboka Timeline Analitika', hint: 'CS @ 10:00, smrti 45 s prije Zmaja/Barona, izgubljeni objektivi.', tiers: PRE },
    ],
  },
  {
    title: 'Prije meča',
    rows: [
      { label: 'Scouting: OTP igrači', hint: 'Ko od protivnika igra samo jednog šampiona i koliko dobro.', tiers: STD },
      { label: 'Scouting: hot streak', hint: 'Protivnici koji su u nizu pobjeda.', tiers: STD },
      { label: 'Scouting: lose-streak i tilt', hint: 'Ko je u nizu poraza i lako se tiltuje.', tiers: STD, soon: true },
      { label: 'Scouting: autofill', hint: 'Ko igra van svoje glavne uloge.', tiers: STD, soon: true },
      { label: 'Scouting: jungle pathing', hint: 'Gdje protivnički jungler najčešće počinje.', tiers: STD, soon: true },
    ],
  },
  {
    title: 'Tokom meča',
    rows: [
      { label: 'Live kartice: tajmeri objektiva', hint: 'Zmaj, Baron, Herald i Grubs u overlay-u (Alt+O).', tiers: STD },
      { label: 'Live kartice: opasnost od ganka', hint: 'Upozorenje kad je protivnički jungler blizu tvoje linije.', tiers: STD, soon: true },
      { label: 'Live kartice: pametni item build', hint: 'Sljedeći item prema protivnicima i stanju meča.', tiers: STD, soon: true },
    ],
  },
  {
    title: 'Glas i trening',
    rows: [
      { label: 'Dvosmjerni AI Voice Coach', hint: 'Trener ti priča uživo, a ti ga pitaš glasom (drži Alt+V).', tiers: PRE, highlight: true, soon: voiceSoon },
      { label: 'Personalizovani AI Trening Plan', hint: 'Plan vježbe za tvoj champion pool.', tiers: PRE, soon: true },
    ],
  },
];

/** "14,99 € / mj" -> { amount: "14,99", currency: "€", period: "/ mj" }; null if it doesn't parse. */
export function splitPrice(label: string): { amount: string; currency: string; period: string } | null {
  const m = label.trim().match(/^([€$£]?)\s*([\d.,]+)\s*([€$£]|[A-Z]{3})?\s*(\/\s*.+)?$/);
  if (!m) return null;
  return { amount: m[2], currency: m[1] || m[3] || '', period: (m[4] || '').replace(/\s+/g, ' ') };
}
