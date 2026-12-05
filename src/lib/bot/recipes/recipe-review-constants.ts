/**
 * Review markers shared by the server gate and the admin page. Kept free of
 * server imports so client components can read them.
 */

/** reviewedBy value for recipes approved by the JEV gate. Not a user id. */
export const AUTO_REVIEWER = 'auto-jev';

/** Only rows written by the model proposer are eligible for auto-review. */
export const AUTO_LEARN_SOURCE = 'AUTO_LEARN';

/**
 * Prefix of the reviewNote written when auto-review leaves a recipe pending.
 * The sweep skips rows that carry it, so a failed recipe is judged once until
 * an admin edit clears the note.
 */
export const AUTO_REVIEW_NOTE_PREFIX = 'Auto-review: ';

/** Shown next to answers that were computed with an auto-approved recipe. */
export const AUTO_APPROVED_ANSWER_NOTE =
    'Angka dari resep otomatis yang belum ditinjau admin.';
