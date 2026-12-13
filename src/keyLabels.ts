/** Shortcut labels follow the platform: ⌘ on Apple devices, Ctrl elsewhere (the handlers accept both keys). */
export const IS_APPLE =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/i.test(
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || navigator.userAgent
  );

export const MOD = IS_APPLE ? '⌘' : 'Ctrl+';

/** Rewrites every ⌘ in a label for this platform, e.g. mod('⌘K') is 'Ctrl+K' on Linux and Windows. */
export const mod = (label: string): string => (IS_APPLE ? label : label.replace(/⌘\+?/g, 'Ctrl+'));

/** Alt / Option, for the workspace tab shortcuts (browsers keep ⌘T, ⌘W and Ctrl+Tab for their own tabs). */
export const ALT = IS_APPLE ? '⌥' : 'Alt+';
