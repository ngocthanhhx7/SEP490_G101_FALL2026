import { it } from '@jest/globals';

// A case whose expected result follows Report 3 while the code still behaves differently.
// CI stays green until the defect is fixed (it.failing then fails and must become it).
// R51_STRICT=1 reports the case as Failed, which is how Report 5.1 results are recorded.
export const itDefect = process.env.R51_STRICT === '1' ? it : it.failing;
