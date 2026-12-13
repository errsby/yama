/**
 * "Report a problem" on artist, album and track pages. The report goes to smart healing at the top of the
 * queue (server/heal/reports.ts); how it went (queued, fixed, couldn't fix) arrives in Notifications.
 */
import { alertDialog, choiceDialog } from '../components/AppDialog';
import { reportHealProblem, type HealReportReason, type HealReportTarget } from '../api';

const CHOICES: Record<HealReportTarget['type'], Array<{ value: HealReportReason; label: string; hint?: string }>> = {
  artist: [
    { value: 'missing-tracks', label: 'Releases are missing', hint: 'Albums, EPs or singles that should be here' },
    { value: 'wrong-art', label: 'The picture is wrong or missing' },
    { value: 'wrong-info', label: 'Wrong details or links' },
    { value: 'duplicate', label: 'This artist is listed twice' },
    { value: 'other', label: 'Something else' },
  ],
  album: [
    { value: 'missing-tracks', label: 'Tracks are missing' },
    { value: 'wrong-art', label: 'The cover is wrong or missing' },
    { value: 'wrong-info', label: 'Wrong type, details or links', hint: 'e.g. an EP shown as an album' },
    { value: 'duplicate', label: 'This release is listed twice' },
    { value: 'other', label: 'Something else' },
  ],
  track: [
    { value: 'wrong-info', label: 'Wrong or missing details', hint: 'Length, year, ISRC or links' },
    { value: 'wrong-art', label: 'The cover is wrong or missing' },
    { value: 'missing-tracks', label: 'Its release is missing tracks' },
    { value: 'other', label: 'Something else' },
  ],
};

const NOUN = { artist: 'artist', album: 'release', track: 'track' } as const;

export async function openReportProblem(target: HealReportTarget, signedIn: boolean): Promise<void> {
  if (!signedIn) {
    await alertDialog({ title: 'Report a problem', message: 'Sign in to report a problem. Fixes made from reports are shared with everyone.' });
    return;
  }
  const picked = await choiceDialog({
    title: 'Report a problem',
    message: `What is wrong with this ${NOUN[target.type]}?`,
    choices: CHOICES[target.type],
    textLabel: 'Anything else? (optional)',
    textPlaceholder: 'e.g. which tracks are missing',
    confirmLabel: 'Send report',
  });
  if (!picked) return;
  try {
    const res = await reportHealProblem(target, picked.choice as HealReportReason, picked.text);
    const message =
      res.status === 'queued'
        ? "Thanks. A fix is being looked for now; you'll get a notification when it's done."
        : res.status === 'fixed'
          ? 'Thanks. That already looks fixed; reload the page if it still shows the problem.'
          : res.status === 'review'
            ? "Thanks. It's been sent for review; you'll get a notification when someone decides."
            : res.status === 'none'
              ? "Thanks. Nothing that needed changing could be found right now; the report is kept."
              : 'Thanks. The report is kept for review.';
    await alertDialog({ title: 'Report sent', message });
  } catch (err: any) {
    await alertDialog({ title: "Couldn't send the report", message: err?.message || 'Try again in a moment.' });
  }
}
