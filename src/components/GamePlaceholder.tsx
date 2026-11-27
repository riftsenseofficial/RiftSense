import { ArrowLeft, type LucideIcon } from 'lucide-react';

interface GamePlaceholderProps {
  title: string;
  icon: LucideIcon;
  note: string;
  onBack: () => void;
}

/** Stand-in for the LoL / TFT screens until they are built (Steps 2+). */
export default function GamePlaceholder({ title, icon: Icon, note, onBack }: GamePlaceholderProps) {
  return (
    <div className="flex h-full flex-col bg-hub-glow">
      <nav
        aria-label={title}
        className="flex h-11 shrink-0 items-center gap-3 border-b border-line bg-obsidian-bar px-3.5"
      >
        <button
          type="button"
          aria-label="Back to Hub"
          onClick={onBack}
          className="flex h-[30px] w-[30px] items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-brand-primary/15 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent"
        >
          <ArrowLeft size={18} />
        </button>
        <span className="flex h-[26px] w-[26px] items-center justify-center rounded-lg border border-brand-accent/35 bg-brand-primary/20 text-brand-accent">
          <Icon size={15} />
        </span>
        <span className="font-display text-[15px] font-semibold">{title}</span>
      </nav>
      <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
        <h1 className="font-display text-xl font-semibold">{title}</h1>
        <p className="max-w-sm text-[13px] text-ink-muted">{note}</p>
      </div>
    </div>
  );
}
