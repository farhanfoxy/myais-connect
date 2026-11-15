'use client';

import { useEffect, useRef, useState } from 'react';
import { Crop, Minus, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { cropProfilePhoto, type PhotoCrop } from '@/lib/profile-photo-crop';

export function ProfilePhotoCropper({ file, onCancel, onComplete }: Readonly<{
  file: File; onCancel: () => void; onComplete: (file: File) => void;
}>) {
  const [sourceUrl] = useState(() => URL.createObjectURL(file));
  const [crop, setCrop] = useState<PhotoCrop>({ x: 50, y: 50, zoom: 1 });
  const [drag, setDrag] = useState<{ pointerId: number; x: number; y: number; cropX: number; cropY: number } | null>(null);
  const [working, setWorking] = useState(false); const [error, setError] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null); const frameRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    dialogRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { URL.revokeObjectURL(sourceUrl); document.body.style.overflow = previousOverflow; };
  }, [sourceUrl]);
  useEffect(() => { function keydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && !working) onCancel();
    if (event.key !== 'Tab') return;
    const focusable = [...(dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex="0"]') ?? [])];
    const first = focusable[0]; const last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }
    document.addEventListener('keydown', keydown); return () => document.removeEventListener('keydown', keydown); }, [onCancel, working]);
  function pointerDown(event: React.PointerEvent<HTMLDivElement>) {
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ pointerId: event.pointerId, x: event.clientX, y: event.clientY, cropX: crop.x, cropY: crop.y });
  }
  function pointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const rect = frameRef.current?.getBoundingClientRect(); if (!rect) return;
    setCrop(value => ({ ...value,
      x: Math.min(100, Math.max(0, drag.cropX - (event.clientX - drag.x) / rect.width * 100)),
      y: Math.min(100, Math.max(0, drag.cropY - (event.clientY - drag.y) / rect.height * 100)),
    }));
  }
  function reposition(event: React.KeyboardEvent<HTMLDivElement>) {
    const movement = event.shiftKey ? 5 : 1;
    const offsets: Record<string, [number, number]> = {
      ArrowLeft: [-movement, 0], ArrowRight: [movement, 0], ArrowUp: [0, -movement], ArrowDown: [0, movement],
    };
    const offset = offsets[event.key]; if (!offset) return;
    event.preventDefault();
    setCrop(value => ({ ...value, x: Math.min(100, Math.max(0, value.x + offset[0])),
      y: Math.min(100, Math.max(0, value.y + offset[1])) }));
  }
  async function apply() {
    setWorking(true); setError('');
    try { onComplete(await cropProfilePhoto(file, crop)); }
    catch { setError('We could not crop this photo. Try another JPEG, PNG or WebP image.'); setWorking(false); }
  }
  return <div className="photo-crop-backdrop"><div ref={dialogRef} className="photo-crop-dialog" role="dialog" aria-modal="true"
    aria-labelledby="photo-crop-title" aria-describedby="photo-crop-description" tabIndex={-1}>
    <header><div><span><Crop /></span><div><h2 id="photo-crop-title">Adjust profile photo</h2>
      <p id="photo-crop-description">Drag to reposition, then zoom until your face is framed clearly.</p></div></div>
      <button type="button" aria-label="Cancel photo crop" onClick={onCancel} disabled={working}><X /></button></header>
    <div ref={frameRef} className="photo-crop-frame" tabIndex={0} aria-label="Reposition profile photo"
      onKeyDown={reposition} onPointerDown={pointerDown} onPointerMove={pointerMove}
      onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)}>
      {sourceUrl && /* eslint-disable-next-line @next/next/no-img-element */
        <img src={sourceUrl} alt="Profile photo crop preview" draggable={false}
          style={{ objectPosition: `${crop.x}% ${crop.y}%`, transform: `scale(${crop.zoom})` }} />}
      <span aria-hidden="true" /></div>
    <label className="photo-crop-zoom" htmlFor="profile-photo-zoom"><Minus aria-hidden="true" /><span>Zoom</span>
      <input id="profile-photo-zoom" type="range" min="1" max="3" step="0.05" value={crop.zoom}
        onChange={event => setCrop(value => ({ ...value, zoom: Number(event.target.value) }))} /><Plus aria-hidden="true" /></label>
    {error && <p className="photo-crop-error" role="alert">{error}</p>}
    <footer><Button type="button" variant="secondary" onClick={onCancel} disabled={working}>Cancel</Button>
      <Button type="button" onClick={() => void apply()} disabled={working}>{working ? <><Spinner /> Cropping…</> : 'Use cropped photo'}</Button></footer>
  </div></div>;
}
