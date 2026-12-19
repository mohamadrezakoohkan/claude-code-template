import type { CSSProperties } from 'react';

/**
 * One spring for all layout movement. It settles in about 250 ms, so the screen
 * keeps up with speech without feeling busy to other people in the room.
 */
export const SPRING = { type: 'spring', stiffness: 520, damping: 44, mass: 0.9 } as const;

export const hueStyle = (hue: number) => ({ '--hue': hue }) as CSSProperties;
