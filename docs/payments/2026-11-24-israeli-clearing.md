# Israeli card clearing vs PayPal / Merchant of Record (2026-11-24)

General information, not legal or tax advice. "ns" = not stated on the official pages read. Only public pages were read; no forms submitted.

| | Isracard | Cal | Tranzila | Takbull | Rivhit iCredit | Gamaf (Phoenix Gama) |
|---|---|---|---|---|---|---|
| Kind | Acquirer ([1]) | Acquirer ([2]) | Gateway; separate acquirer ("Tranzila Finance" link) ([3]) | Payments + invoicing platform; type ns ([4]) | Clearing + invoicing; type and acquirer ns ([5]) | Acquirer, issues its own supplier number ([6]) |
| Who can join | Business account for "self-employed and licensed"; osek patur ns ([1]) | Needs ID copy, bank-account letter, proof of business if working from home; osek patur ns ([2]) | Supplier number needs an Israeli company or osek murshe plus Israeli bank account (FAQ) ([7]); osek patur page says it is welcome but needs an acquirer ([8]) | Account types include osek patur; card eligibility ns ([4]) | ns | Small to large businesses; osek patur ns ([6]) |
| Online fit | Website clearing track, "fits any CMS"; API ns ([1]) | Website track exists; details ns ([2]) | Hosted page, iframe, hosted fields, API, tokenization, refunds ([3]; docs.tranzila.com) | Payment pages, API, webhooks, recurring ([4]) | Payment links, embedded forms, standing orders, 3DS ([5]) | Online sign-up; API ns ([6]) |
| Foreign cards / USD | Cards not issued in Israel: 3% (business account) or 2.9% (website track); USD ns ([1]) | Non-Israeli cards 3.25% (physical track); USD ns ([2]) | Accepts international cards; ILS or USD, other currencies pre-arranged ([7]) | ns | ns official; non-official (Wix help) says USD is supported ([9]) | ns |
| Fees | Website: 1.20%, no joining or monthly fee; business account 0.95%, 24 months fee-free; Amex +0.6-0.7%; contract length ns ([1]) | Physical track 0.9%, 109 NIS/month account fee (waived if fees exceed it), first month free; website track price ns; contract ns ([2]) | From 29 NIS/month (mobile); rest ns ([3]) | 0.9-1.4% plus module fees; 1 NIS per extra document or transaction over cap; contract ns ([4]) | ns | ns ("special terms", quote on request) ([6]) |
| Digital goods / games rules | ns | ns | ns | ns | ns | ns |

Note: the Gamaf landing page (stgland.com) is a marketing lead page by a third-party agency; the provider is Phoenix Gama Ltd ([10]); facts come from gamaf.co.il. Cal's 0.9% is the physical track; its website price is not shown.

## Stays true for any Israeli clearing option (confirm with an accountant)
- The developer is the seller: foreign VAT/GST on digital sales to EU/UK consumers is his to register for and file.
- Chargebacks are his to handle and bear.
- An Israeli business registration (osek patur or murshe, or company) and an Israeli bank account are needed; Tranzila's FAQ names a company or osek murshe ([7]). Whether osek patur suffices depends on each acquirer, so ask.

## Comparison for this case
- Foreign cards: the Israeli clearers above publish 2.9-3.25% for non-Israeli cards (Isracard, Cal), or nothing (others). PayPal and MoR fees were not researched here; compare separately.
- Only an acquirer or gateway needing an acquirer (Tranzila) is a two-contract path; Gamaf and Isracard are single-agreement but the published pages never confirm USD pricing.
- A Merchant of Record becomes the seller: it handles VAT and chargebacks, which no Israeli clearer does. This is the main advantage for worldwide digital sales.
- PayPal business accepts worldwide buyers and USD with no Israeli acquirer, but the developer is still the seller for tax and disputes.
- Israeli clearing is easiest only if most buyers are Israeli; for mostly foreign buyers it is not simpler.

## Sources
[1] https://www.isracard.co.il/lobby-clearance/business
[2] https://www.cal-online.co.il/business/slika/slikapackages/
[3] https://www.tranzila.com/
[4] https://takbull.co.il/ (and /faq/)
[5] https://land.rivhit.co.il/credit_card_clearing/
[6] https://www.gamaf.co.il/solutions/%d7%a1%d7%9c%d7%99%d7%a7%d7%aa-%d7%9b%d7%a8%d7%98%d7%99%d7%a1%d7%99-%d7%90%d7%a9%d7%a8%d7%90%d7%99-%d7%9e%d7%90%d7%92%d7%93/
[7] https://tranzila.com/faq.html
[8] https://tranzila.com/עוסק-פטור/
[9] Non-official: https://support.wix.com/he/article/חיבור-icredit-בתור-חברת-סליקה
[10] https://gamaf.stgland.com/ (marketing page, non-official)
