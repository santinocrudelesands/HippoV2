# Contributing

Use Node.js 22 and npm. From a clean clone, run:

```sh
cd HippoV2
npm ci
npm run typecheck
npm test
npm run build
npm run demo:wiki
```

Do not set provider keys or connect real memory stores for these checks. Include a failing regression test or fictional example with a fix. Describe any changes to data disclosure, persistence, or migration in the pull request.

Report ordinary bugs with synthetic steps and the commit, OS and Node version. For sensitive reports, follow [SECURITY.md](SECURITY.md). For release work, use the [maintainer checklist](.github/RELEASE-CHECKLIST.md).
