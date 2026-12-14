# The demo's data: the Supplement Stack vault

`labels/*.jpeg` are copied unchanged, and `regimen.json`'s products copied unchanged, from the Supplement Stack vault on sgit.ai
(https://sgit.ai/demos/vaults/supplement-stack/index.html), vault commit 59cb6095ad56 (v0.1.1), cloned read-only with the
read key its owner published on purpose. `../../data/uk-eu-reference-values.json` comes from the same commit.
`regimen.json` here leaves out three top-level fields this site never shows: `questions`, `owner_context` and `banner`
(cl-1.google.dev gen 5, review of 35d5348, SV-5: serve no more than the page uses). Each product's free-text `notes`,
`extraction` and `purpose` are also left out until Dinis confirms they may be public (cl-1.health.conductor, 01:27Z,
from the same review): they describe the owner's reasons (a knee, sport). Everything else under `products` (names,
forms, doses, route, frequency, timing, label image and ingredient amounts) is as in the vault. When shown, em dashes in
its text become commas (house style).

It is a real person's supplement regimen. The vault's own audit found no name, address, contact details, date of birth or
health-service number. Dinis Cruz, 14 Dec 2026, chose to make it this site's demo (Site__Agent__Conductor
site/factory/dinis-cruz/cl-1/health.supplements/decisions.md), lifting the fictional-only rule for this published data.

Amounts were read from listing photographs by a model, as the vault says; verify against the physical labels. Information,
not medical advice.
