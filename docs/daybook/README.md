# Daybook for web and mobile

Implementation and design reference · December 2026

Daybook helps someone supervise an automated trading session. At a glance, they should know what needs permission, what the system did, which rule intervened and what changed in the account. A decision stays inspectable even when there was no order.

The implementation lives in [shared components](../../apps/mobile/src/components/daybook), [responsive frame](../../apps/mobile/src/components/AppShell.tsx) and [Expo routes](../../apps/mobile/app). Web and native use the same signed-in API queries. The standalone prototypes and QA screenshots use simulated accounts. The screen map below describes the original design examples. Actual available actions depend on account permissions and returned data.

- Deploy the matching API alongside the client for ledger search, decision counts and account history. A connected broker waits for a matching reconciler snapshot. The chart uses observed balances for the selected broker across 1, 7 or 30 days. The realized result covers a rolling 24 hours.
- The deck opens existing order reviews or audit records. Swiping and navigating have no order side effects. The sizing preview accepts two integer parameters, size_pct and max_shares, for a pending long equity buy. It neither runs arbitrary code nor saves a live policy.
- The [company registry](../../apps/mobile/src/components/daybook/companies.ts) maps bundled marks to symbols, including OCC underlyings. Unknown tickers use initials. Keep logo attribution and license information alongside the assets.

## Navigation and feedback

Settings opens separate screens for broker connections, trading controls and notifications. The desktop rail stays visible on these routes. Portfolio recycles open and closed position rows. The ledger requests 15 decisions per page.

## Motion

Every movement reports a real change. Animate transform and opacity on the UI thread. The two exceptions are the equity line, whose path morphs between ranges, and the filter chip highlight, which resizes. Springs are critically damped, exits are faster than entrances, and gestures can be caught mid-flight. With reduced motion, state changes at once and nothing is lost.

| Behavior | What happens | Where |
|---|---|---|
| Press | Scale 0.97 in 100 ms, spring back. Haptics only for commits and selection changes. | [press.tsx](../../packages/ui/src/press.tsx) |
| Figures | Changed digits roll over 450 ms, up for a rise and down for a fall. No count-up on first paint. Screen readers get the final value. | [RollingNumber](../../apps/mobile/src/components/daybook/RollingNumber.tsx) |
| Journal | The sun arcs with the US session and a moon means closed, with the same fact in words. Sun and hills parallax, then a compact header with the portfolio value takes over. | [JournalCover](../../apps/mobile/src/components/daybook/JournalCover.tsx), [session clock](../../apps/mobile/src/lib/marketSession.ts) |
| Decision deck | The card follows the finger and the next one rises with the drag. Release settles by distance and velocity. Arrows and J/K do the same. Browsing never approves anything. | [DecisionDeck](../../apps/mobile/src/components/daybook/DecisionDeck.tsx) |
| Equity chart | Draws in once. Press, hold and drag for a crosshair with time and value, one selection tick per snapshot. Arrow keys and VoiceOver adjust step through it. A range change morphs over 240 ms. | [ChartLine](../../apps/mobile/src/components/daybook/ChartLine.tsx) |
| Pipeline | Stages flow in once in reading order and expand on tap. Each states its window (latest sweep or 30 days). A stage with no recorded count reads "unavailable". | [AgentPipeline](../../apps/mobile/src/components/daybook/AgentPipeline.tsx) |
| Lists and controls | Expand, insert and remove over 200 ms with 140 ms exits. Segmented controls and filter chips slide one highlight over about 210 ms. | [MotionPrimitives](../../apps/mobile/src/components/daybook/MotionPrimitives.tsx) |
| Orders | Approve, close and cancel show only what the server said: checking, submitted, accepted or blocked with its rule. There is no optimistic success. | [order states](../../apps/mobile/src/lib/orderState.ts) |
| Sheets | Follow the finger from the grabber and dismiss by distance or velocity, above the home indicator. | [Sheet](../../apps/mobile/src/components/daybook/Sheet.tsx) |

The server checks risk and sends an order within one request, so the app cannot show those as two separate steps.

## Morrow on the Home Screen

The Journal and app icon share a rising sun. The illustration is decorative. Keep the 24-hour realized result separate from the list of recent paper exits. Each exit expands to show the entry signal and a link to the decision. Open Settings → Notifications in the installed app to enable paper exit alerts for that device.

On web, resolve the saved appearance before drawing the page. Keep the canvas, dock, browser chrome and text in the same mode on launch, resume and system changes. The appearance switch fades over 180 ms where supported. The dock slides a neutral highlight under the selected tab. Both changes apply immediately with reduced motion.

## Screen map

| # | Screen | What the person can learn or do |
|---|---|---|
| 01 | Journal | Review the next decision, see gross profit and inspect refusals. Swipe changes the card only. |
| 02 | Order review | Check broker, instrument, quantity, limit, maximum cost and planned exit before explicit confirmation. |
| 03 | Ledger | Search the six examples by symbol, company, reason or rule. Show the result count and a way to clear a failed search. |
| 04 | Blocked trades | See the evolving benefit of declining the orders. Separate avoided losses from missed gains. |
| 05 | Risk check | Compare the 6.4% proposed exposure to the 6% limit. Record the first veto and the quote time. |
| 06 | Portfolio | Inspect account value by period and the allocation of invested capital. Keep cash outside the allocation denominator. |
| 07 | Position | Link a fill to its decision, chart price since purchase and show the most recent position status. |
| 08 | Brokers | Keep broker, currency, account mode, permissions and last successful sync together. |
| 09 | Controls | Separate buy and sell permissions. Pausing entries leaves protective exits distinct. |
| 10 | Daily report | Chart daily realized results around a zero baseline, then reconcile the change in open positions. |
| 11 | Agents | Show the outcome of 84 decisions over 30 days. Select a category to isolate it, then inspect an example. |
| 12 | Agent review | Follow a setup through screening, disagreement, checks skipped and the recorded hold. |
| 13 | Agent code | Edit a constrained strategy draft and replay one local example. No arbitrary code execution or deployment. |
| 14 | Trade review | Explain the closing rule, entry, peak, exit, missing fees and the user's rating. |
| 15 | Ghost P&L | Show provisional, final and unpriced states. Keep the effect of refusing separate from the hypothetical trade itself. |
| 16 | Approval issues | Expired, risk blocked, decided elsewhere, broker offline, request failure and empty queue. |
| 17 | Order status | Working, closing, vetoed, external, closed, missing, empty, unknown expiry and failed close. |
| 18 | Watchlist | Default universe, valid symbol, duplicate, invalid input and return to defaults. |
| 19 | Calibration | Show the denominator for graded trades. Distinguish ungraded, graded and fully reviewed states. |
| 20 | System status | Entry halt, delayed quotes, broker reauthorization, live lock, loading, ledger error, market closed, agent budget and four sign-in states. |

## Layout and visual language

- Use Newsreader for titles and the lead decision, Figtree for controls and explanations, Figtree with tabular numerals for money and changing figures. Keep the currency visible.
- At 900 CSS pixels and above, use a persistent left rail and a two-column workspace. Give the decision the wider column and put evidence beside it. Constrain the workspace on large displays.
- Below 900 CSS pixels, stack the decision above the feedback controls. Keep Journal, Ledger, Agents, Review and Settings in the dock. Its five 54 px touch targets sit above the home indicator. Apply the bottom inset once, outside the rounded bar.
- Target 16 px body copy, 14 px secondary text, 33–42 px phone titles, 42–62 px desktop titles and 44 px minimum touch areas. Give the phone 21 px side margins, reducing to 14 px on compact screens. Allow wrapping and test at enlarged text settings.
- Use warm paper (#FAF9F5) and white cards in light mode. Use pure black (#000000) and charcoal cards (#1C1C1E) in dark mode. Use electric lime (#A4FF00) for active controls and key labels in dark mode, with deep leaf green on light surfaces. Reserve illustration and colored paper for the Journal sunrise and decision deck. Reserve green and red for meaningful outcomes, risk and safety. Keep navigation icons aligned and section backgrounds neutral.
- Use the card stack for sequential decisions. Use rows for comparison and a time-ordered trace for causality. Avoid putting every number inside a separate box.
- Motion follows the rules under [Motion](#motion). No ambient loops. Honor reduced motion and never require a gesture to complete an action.
- Pair color with text, count, sign and time window. Provide keyboard alternatives, readable focus, a textual chart summary and screen-reader labels for outcome groups. Test both themes on physical devices before release.

## Accounting and dot semantics

**One dot represents one decision in the selected account, market and time window.** In the sample, 28 executed + 32 blocked + 20 held + 4 pending = 84. Within the 32 blocked, 18 avoided a loss, 8 missed a gain and 6 had no quote. Pending includes one approval and three working orders. Partial fills, cancelled orders and zero-return ghosts need explicit categories if present. Never count a decision twice. Dollar amounts on the Journal are for today, not the 30-day population.

[AgentDots](../../apps/mobile/src/components/daybook/AgentDots.tsx) uses exact server counts, with up to 168 decisions per page. The categories include partial fills with fills, and separate flat and unpriced outcomes. Tapping a category highlights its dots. The ledger opens the searchable history. On older servers without counts only aggregates are available.

- Gross realized P&L is the closed result before fees. Three contracts × 100 × ($4.62 − $3.00) = $486. Unavailable fees or net results display as an em dash. Today's illustrative account change is $486 + $822.39 in open gains = $1,308.39, assuming no other flows.
- Ghost P&L carries the sign of the hypothetical trade. Tesla −$320 and AMD +$95 total −$225. The estimated benefit of declining both is +$225. Do not add it to account P&L. Include missed upside even on a day the rules helped.
- Show quote time, mark age, pending count, currency and observation horizon. Keep partial observations separate from final results. The example uses five trading days. Follow [ghost service](../../apps/api/app/services/council/ghost_service.py) for actual finality. Missing prices stay unavailable. An expired quote never becomes a zero.
- Keep agent proposals separate from deterministic sizing and risk decisions. See the [agent contract](../AGENT_SCORING_AND_TOOLS.md). Log proposal ID, run ID, strategy version, both votes, data timestamp, check outcome, approval identity, broker acknowledgement, fills and exit reason. Link each status to the same timeline.
- Treat proposed, approved, submitted, working, filled and closed as distinct. Reconcile a timeout against the broker before retry. Preserve a risk-blocked pending approval until the actual server state changes. Use [position handling](../../apps/mobile/app/positions.tsx) for races and [trading mode](../TRADING_MODE.md) for permission boundaries. A theme or local toggle can never authorize live trading.

## Journal and ledger behavior

- Open the Journal with gross realized P&L and the account change for today. Show the period beside each metric. The desk overview links to approvals, open positions, agent scheduling, system checks and recent decisions. Keep full diagnostics in System status. An unavailable feed must never imply zero holdings or a healthy system.
- A stored HOLD can carry a risk refusal. Use the ledger outcome to separate Blocked from Held in both lists and filters. Preserve the original record. A strategy match alone does not imply approval, submission or execution.
- Use [decision text formatting](../../apps/mobile/src/lib/decisionText.ts) for strategy names, directional checks, analyst notes and sizing. Preserve signs, prices and precision. Keep the selected row rounded and the timeline readable with long unbroken text in the ledger, approval and portfolio views.

## Release checks

Verify the complete sign-in, biometric lock, broker reconnect, approval, cancellation and close paths in an isolated paper account before release. Check both themes, large type, reduced motion and safe areas on physical devices. For backend tests, leave provider credentials empty to use the local model fixtures. The prototype scenario selector stays outside the app.
