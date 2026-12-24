import type { useFreeze } from './useFreeze';
import { useRef } from 'react';

export const formatFreezeTime = (seconds: number) => `${Math.floor(seconds / 3600).toString().padStart(2, '0')}:${Math.floor(seconds % 3600 / 60).toString().padStart(2, '0')}`;

export default function FreezeControls({ freeze }: { freeze: ReturnType<typeof useFreeze> }) {
  const nextButton = useRef<HTMLButtonElement>(null);
  if (freeze.warning) return <p role="status" className="border-b border-[#7a5b19] bg-[#3b2c0d] px-4 py-2 text-sm text-[#ffe8a3]">{freeze.warning}</p>;
  if (freeze.cutoff === undefined || freeze.state === 'scheduled') return null;
  const action = 'min-h-11 whitespace-nowrap rounded-sm px-3 py-1.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f5d58a] disabled:opacity-50 aria-disabled:opacity-50';
  const secondary = `${action} border border-[#475a71] text-[#edf4fc] hover:bg-[#203148]`;
  const primary = `${action} bg-[#f5d58a] text-[#201805] hover:bg-[#ffe6a8]`;
  const quiet = `${action} text-[#c1d1e3] hover:text-white hover:underline`;
  return <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-[#35475d] bg-[#0b1726] px-3 py-1 text-[#edf4fc] sm:px-5">
    <div className="mr-auto flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 py-1.5">
      <span className={freeze.provisional ? 'text-sm text-[#c1d1e3]' : 'text-sm font-semibold text-[#f5d58a]'} role="status" aria-live="polite">
        {freeze.state === 'unfrozen' ? 'Standings unfrozen'
          : freeze.state === 'revealed' ? 'Reveal complete'
            : freeze.state === 'revealing' ? (freeze.announcement || 'Reveal ready')
              : 'Standings frozen'}
      </span>
      {freeze.waitingForJudging && freeze.state !== 'unfrozen' && <span role="status" className="text-sm text-[#c1d1e3]">Waiting for judging</span>}
      {freeze.provisional && <span role="status" aria-live="polite" className="order-first text-sm font-semibold text-[#f5d58a]">Provisional results</span>}
    </div>
    {freeze.state !== 'unfrozen' && <div className="flex min-w-0 flex-wrap items-center gap-2">
      {freeze.canOverride && <button className={secondary} onClick={() => {
        freeze.revealAnyway();
        requestAnimationFrame(() => nextButton.current?.focus());
      }} type="button">Reveal anyway</button>}
      {freeze.state === 'frozen' && !freeze.canOverride && <button className={primary} disabled={!freeze.finished} onClick={() => {
        freeze.start();
        requestAnimationFrame(() => nextButton.current?.focus());
      }} type="button">Start reveal</button>}
      {(freeze.state === 'revealing' || freeze.state === 'revealed') && <>
        <button ref={nextButton} className={primary} aria-disabled={freeze.state === 'revealed'} onClick={() => {
          if (freeze.state !== 'revealed') freeze.next();
        }} type="button">Next</button>
        <button className={secondary} aria-disabled={freeze.state === 'revealed'} onClick={() => {
          if (freeze.state !== 'revealed') freeze.toggleAuto();
        }} type="button">{freeze.auto ? 'Pause' : 'Auto reveal'}</button>
      </>}
      <button className={quiet} onClick={freeze.unfreeze} type="button">Unfreeze now</button>
    </div>}
    <span className="sr-only">Viewer presentation only. Source results remain available on Codeforces and in the browser.</span>
  </div>;
}
