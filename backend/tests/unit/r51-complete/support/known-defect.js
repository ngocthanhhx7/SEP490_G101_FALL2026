// A case whose expected result follows Report 3 while the code still behaves differently.
// The default (CI) run asserts the exact behaviour of the defect, so any other error stays
// red and a fix turns the test red until it is updated. R51_STRICT=1 asserts the Report 3
// expectation, which is how Report 5.1 results are recorded.
export const knownDefect = ({ report3, current }) => (process.env.R51_STRICT === '1' ? report3 : current);
