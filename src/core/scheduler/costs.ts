import type { Minutes } from '../types';

// Alla vikter i planeringen är uttryckta i minuter körning. Ett straff på 90 betyder:
// "hellre köra 90 minuter extra än att skjuta jobbet en dag".

/** Straff per dag som jobbet skjuts fram, efter prioritet (1 akut, 2 normal, 3 kan vänta). */
export const DAY_PENALTY: Record<number, number> = { 1: 400, 2: 90, 3: 45 };

/** Straff för att dela ett jobb på en dag mer än nödvändigt. */
export const EXTRA_DAY_PENALTY = 400;

/** Straff för att planera efter sista datum, plus straff per dag efter. */
export const LATE_PENALTY = 1000;
export const LATE_PENALTY_PER_DAY = 200;

/** Avdrag när kundens önskade tekniker får jobbet. */
export const PREFERRED_TECH_BONUS = 60;

/**
 * Straff för att flytta ett jobb som redan har en dag. Kunden kan ha fått tiden och teknikern kan
 * ha planerat efter den. Ett nytt jobb får därför bara knuffa undan ett planerat om det sparar mycket.
 */
export const MOVE_DAY_PENALTY = 150;

/** Straff för att byta tekniker på ett jobb som redan har en. */
export const MOVE_TECH_PENALTY = 40;

/** Ett nytt jobb med sista datum inom så många dagar räknas som brådskande. */
export const URGENT_DEADLINE_DAYS = 5;

/** Ett brådskande jobb får knuffa undan ett annat jobb de första så här många dagarna. */
export const BUMP_DAYS = 2;

/** Vad ett jobb utan plats räknas som, när planer jämförs. */
export const UNPLANNED_COST = 5000;

/** Liten vikt för hur full dagen redan är. Sprider jobben jämnt mellan teknikerna. */
export const LOAD_WEIGHT = 0.05;

/** Marginal innan ett nytt jobb idag kan börja: restid och förberedelse. */
export const TODAY_MARGIN: Minutes = 30;

/** Hur mycket en tid som kunden redan har fått får glida. */
export const PROMISED_SLACK: Minutes = 15;

/** Hur mycket en handflyttad tid får glida. */
export const PINNED_SLACK: Minutes = 5;

/** Minuter per dag som räknas bort för resor när ett jobb delas på flera dagar. */
export const TRAVEL_ALLOWANCE: Minutes = 60;

/** Ett jobb längre än så här stor del av en dag provas även på en dag till. */
export const SPLIT_THRESHOLD = 0.8;
