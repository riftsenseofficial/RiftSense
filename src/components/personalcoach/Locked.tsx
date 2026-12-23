import { openPaywall } from '../../coach/paywall';
import type { Right } from '../../coach/entitlementRules';
import { text, type Text } from '../../intelligence/lol';
import { useText } from '../lolcoach/shared';
import { primary } from '../theory/parts';

const NAME = { free: 'Free', basic: 'Basic', standard: 'Standard', premium: 'Premium' };

/** Says which package has a part of the app, with the way to the packages. */
export default function Locked({ right, what }: { right: Extract<Right, { state: 'no' }>; what: Text }) {
  const tx = useText(), p = right.required && NAME[right.required];
  return (
    <div className="flex flex-wrap items-center gap-3 text-[13.5px] leading-snug">
      <p className="text-ink">{tx(what)} {tx(p ? text(`It is part of the ${p} package.`, `Dio je paketa ${p}.`) : text('It is not available right now.', 'Trenutno nije dostupno.'))}</p>
      {p && <button type="button" className={primary} onClick={() => void openPaywall('coach')}>{tx(text('See packages', 'Pogledaj pakete'))}</button>}
    </div>
  );
}
