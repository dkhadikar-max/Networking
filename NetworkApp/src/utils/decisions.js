// Connect or Skip pressed on someone's own page, passed back to Discover, which owns the cards and the saving.
let listener = null;
export const onDecision = fn => { listener = fn; return () => { if (listener === fn) listener = null; }; };
export const decide = (person, yes) => listener?.(person, yes);
