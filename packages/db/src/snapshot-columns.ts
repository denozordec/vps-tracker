// Conservative superset of rows needing optional fields. In particular a missing
// or whitespace-only currency must keep its historical identity quote.
export const extendedSnapshotRow = `(serviceFrom IS NOT NULL OR serviceUntil IS NOT NULL
  OR ((fxBase IS NOT NULL OR fxRate IS NOT NULL)
    AND (fxSource IS NOT 'identity' OR currency IS NULL OR currency NOT GLOB '*[a-zA-Z]*')))`
