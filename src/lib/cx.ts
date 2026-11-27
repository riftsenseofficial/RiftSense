type ClassValue = string | false | null | undefined;

/** Tiny className joiner (no dependency). */
export const cx = (...classes: ClassValue[]): string => classes.filter(Boolean).join(' ');
