# Technical and regulatory context

This note explains which problem `a11y-arch-mcp` addresses, which public standards it relates to, and what its results do and do not demonstrate. It is technical documentation, not legal advice. Regulatory facts were checked on December 29, 2026.

## Problem

People with disabilities depend on web interfaces that work with a keyboard, a screen reader or enlarged touch targets. Many barriers originate in a few lines of source code, such as an image without a text alternative or a form field without a label. These can be detected before release, when they are cheapest to fix.

## Regulatory background in the United States

- **ADA Title II (state and local governments).** The Department of Justice's 2024 rule (28 CFR Part 35, Subpart H) requires web content and mobile apps to meet **WCAG 2.1 Level AA**, with limited exceptions. An interim final rule published on April 20, 2026 moved the compliance dates to **April 26, 2027** for entities with a population of 50,000 or more, and **April 26, 2028** for smaller entities and special district governments [1].
- **ADA Title III (businesses open to the public).** The Department's position is that the ADA covers the web content of these businesses. There is no equivalent regulation that sets a technical standard [2].
- **Section 508 (federal agencies).** The current standards incorporate WCAG 2.0 Level A and AA [3].

## Why WCAG 2.2 AA

None of these rules requires WCAG 2.2. This project targets it because it is a newer W3C Recommendation and is designed so that content conforming to 2.2 also conforms to 2.1 and 2.0 [4]. Seven of the eight accessibility rules map to criteria that already exist in WCAG 2.1. The exception is target size (2.5.8), which is new in 2.2.

## Why software reliability

An interface that leaks memory, hides errors or updates inefficiently can become slow or fail without explanation. That affects every user, and an error that is never reported cannot be announced by assistive technology either. The six architecture rules look for known causes of these failures in source code. They are engineering heuristics, not legal requirements.

## What the evidence shows

| Evidence                                                                    | Where                    | Demonstrates                              |
| --------------------------------------------------------------------------- | ------------------------ | ----------------------------------------- |
| Source code and version history                                             | This repository          | Authorship and technical approach         |
| Automated tests for all 14 rules, with passing and failing cases            | `tests/auditors.test.ts` | The rules behave as documented            |
| Before/after benchmark: combined penalty from 116 to 0, score from 0 to 100 | `npm run benchmark`      | Results are reproducible by a third party |

## What it does not show

- **Conformance.** The tool checks a subset of WCAG. A score of 100 means that no rule matched, not that a page is accessible or legally compliant.
- **Real-world accuracy.** The benchmark uses one sample component written for this purpose. Error rates on independent code have not been measured.
- **Adoption and real-world impact.** Version 0.1 has no external usage data yet. Evaluating broader impact requires real-world evidence such as package downloads, production use, community contributions, or measurements from third-party repositories.

## Sources

1. [Extension of Compliance Dates, 91 FR 20902 (April 20, 2026)](https://www.federalregister.gov/documents/2026/04/20/2026-07663/extension-of-compliance-dates-for-nondiscrimination-on-the-basis-of-disability-accessibility-of-web)
2. [Guidance on Web Accessibility and the ADA, Department of Justice](https://www.ada.gov/resources/web-guidance/)
3. [Revised 508 Standards, U.S. Access Board](https://www.access-board.gov/ict/)
4. [Web Content Accessibility Guidelines (WCAG) 2.2, W3C](https://www.w3.org/TR/WCAG22/)
