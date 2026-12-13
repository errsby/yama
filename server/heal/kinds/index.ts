/**
 * Every heal kind, in one list. Adding a kind is one file in this folder plus one line here.
 */
import type { HealKind } from '../types';
import { art } from './art';
import { details } from './details';
import { duplicates } from './duplicates';
import { links } from './links';
import { releases } from './releases';
import { releaseType } from './releaseType';
import { namesakes } from './namesakes';
import { newReleases } from './newReleases';
import { tracklist } from './tracklist';

export const KINDS: HealKind[] = [art, tracklist, releases, newReleases, links, namesakes, releaseType, details, duplicates];

export const kindById = new Map(KINDS.map(k => [k.id, k]));
