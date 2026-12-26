/**
 * The one timezone the platform runs on.
 *
 * The fleet and the client are in Riyadh, and so is every reading the screens show: a movement at
 * 14:05 in Riyadh reads 14:05 in the office, on a phone that still thinks it is in Cairo, and on a
 * share link opened abroad. Riyadh is UTC+3 all year with no daylight saving, so the offset never
 * moves; the zone name is still what is stored, because a name survives a policy change and an
 * offset does not.
 *
 * The data stays UTC - every time column is a timestamptz - so this is only how an instant is read
 * and how a wall-clock time the operator typed is turned into an instant. It lives in core so the
 * api, the ingest and the web cannot drift into three different answers.
 */
export const APP_TIME_ZONE = 'Asia/Riyadh';
