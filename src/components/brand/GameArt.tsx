import { useState } from 'react';
const IMAGES: Record<string, string> = { lol: '/games/lol.jpg', tft: '/games/tft.jpg', valorant: '/games/val.jpg', cs2: '/games/cs2.jpg' };
const BG: Record<string, string> = { lol: 'from-[#1E3A8A] to-[#0A0D14]', tft: 'from-[#7C2D12] to-[#0A0D14]', valorant: 'from-[#881337] to-[#0A0D14]', cs2: 'from-[#854D0E] to-[#0A0D14]' };
export function GameArt({ id, className = '' }: { id: string; className?: string }) { const [err, setErr] = useState(false); return !err ? <img src={IMAGES[id]} alt={id} onLoad={(e) => { if (e.currentTarget.naturalWidth === 0) setErr(true); }} onError={() => setErr(true)} className={className + ' object-cover object-center'} /> : <div className={className + ' bg-gradient-to-b ' + BG[id]} />; }
export default GameArt;