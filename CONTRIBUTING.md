# Changing Duelna

- Run `npm run typecheck` and `npm test` before you send a change.
- A repair comes with a test that failed before it.
- A migration only adds. Never edit one that is already on `main`: add a new file, and let the version before still run on the changed database.
- Every new button for venues needs a tool for assistants, or a reason why not (`test/assistants-everywhere.test.ts` checks).
- Every text is there in English and Arabic. The words of the trade are in `plugin/skills/venue-words/SKILL.md`.
- Pages stay calm: no box inside a box, one thing to press first, no explaining sentence where a good name does it. Look at a phone, a computer and Arabic. "The look check" in `docs/how-it-works.md` has the list.
- No real people in the code: no names, numbers or lists of real venues, also not in tests.
