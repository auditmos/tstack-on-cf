## [2.5.2](https://github.com/auditmos/tstack-on-cf/compare/v2.5.1...v2.5.2) (2026-12-29)


### Bug Fixes

* **server-fn:** follow seroval 1.9's rules for what it sends by class ([1434f37](https://github.com/auditmos/tstack-on-cf/commit/1434f37e2ef4f139f1968fe727ffccbc8a044a72)), closes [#64](https://github.com/auditmos/tstack-on-cf/issues/64)

## [2.5.1](https://github.com/auditmos/tstack-on-cf/compare/v2.5.0...v2.5.1) (2026-12-29)


### Bug Fixes

* **ci:** open the weekly deps pull request before any check runs ([8ccfd12](https://github.com/auditmos/tstack-on-cf/commit/8ccfd122cf07977d1489b7d632819c81b10e5840))

# [2.5.0](https://github.com/auditmos/tstack-on-cf/compare/v2.4.11...v2.5.0) (2026-12-22)


### Bug Fixes

* **theme:** make the dark destructive colour readable ([#65](https://github.com/auditmos/tstack-on-cf/issues/65)) ([7bced49](https://github.com/auditmos/tstack-on-cf/commit/7bced4914946d597d41b309a4f2ffb939ca7c39e))


### Features

* **dev:** add the opt-in dev:portless script ([#61](https://github.com/auditmos/tstack-on-cf/issues/61)) ([11d7836](https://github.com/auditmos/tstack-on-cf/commit/11d7836d0153003cab7b06a8617ef9266bdbee7f))
* **dev:** read the dev port from PORT and fail when it is taken ([#61](https://github.com/auditmos/tstack-on-cf/issues/61)) ([5ca1884](https://github.com/auditmos/tstack-on-cf/commit/5ca1884ee5ca1959f5c0709162462db1161ea0d7))

## [2.4.11](https://github.com/auditmos/tstack-on-cf/compare/v2.4.10...v2.4.11) (2026-12-21)


### Bug Fixes

* **clients:** answer 400 to a limit or offset that is not a whole number ([e0d9127](https://github.com/auditmos/tstack-on-cf/commit/e0d91276f7d388c53542778e246be22342dc360a))

## [2.4.10](https://github.com/auditmos/tstack-on-cf/compare/v2.4.9...v2.4.10) (2026-12-21)


### Bug Fixes

* **clients:** make every client reachable from the page ([8131613](https://github.com/auditmos/tstack-on-cf/commit/813161372d97c29dc250378f6be63732058467c0))

## [2.4.9](https://github.com/auditmos/tstack-on-cf/compare/v2.4.8...v2.4.9) (2026-12-21)


### Bug Fixes

* **start:** refuse server function calls from other sites ([ba55821](https://github.com/auditmos/tstack-on-cf/commit/ba558213dfad06f742f40efc427e926a7c547b80))
* **theme:** hydrate without an error once a theme is chosen ([f489680](https://github.com/auditmos/tstack-on-cf/commit/f4896804f202bc255c17b2e6d3689ddc2e365251))

## [2.4.8](https://github.com/auditmos/tstack-on-cf/compare/v2.4.7...v2.4.8) (2026-12-21)


### Bug Fixes

* **db:** refuse a host the driver cannot use before it sees the password ([b4510f7](https://github.com/auditmos/tstack-on-cf/commit/b4510f7efd0f0ced46b92ad4c16cf3ce98b16dca))

## [2.4.7](https://github.com/auditmos/tstack-on-cf/compare/v2.4.6...v2.4.7) (2026-12-21)


### Bug Fixes

* **init:** name the project in one place ([dd52622](https://github.com/auditmos/tstack-on-cf/commit/dd52622e33fefb0f78edbe17fe4c9a56ba8126e7))

## [2.4.6](https://github.com/auditmos/tstack-on-cf/compare/v2.4.5...v2.4.6) (2026-12-17)


### Bug Fixes

* **core:** redact the cause's code as its message ([18706d3](https://github.com/auditmos/tstack-on-cf/commit/18706d37a07f6c6c30aa14dcaa1a48cdab3aa884))
* **core:** the unhandled_error record carries the error's cause ([4825b39](https://github.com/auditmos/tstack-on-cf/commit/4825b39a2e4964813f25e7efd5d9261e52329b9d))
* **db:** the readiness check logs one health_check_failed line ([83baf81](https://github.com/auditmos/tstack-on-cf/commit/83baf8100f577dc9da5638c5d73f91040c5a50a1))
* **seed:** a failed seed writes one seed_failed line ([3743365](https://github.com/auditmos/tstack-on-cf/commit/3743365be527a177eca346de7316210da19aaad8))

## [2.4.5](https://github.com/auditmos/tstack-on-cf/compare/v2.4.4...v2.4.5) (2026-12-17)


### Bug Fixes

* **api:** a thrown value that is not an Error gets the JSON 500 and one record ([d8d49af](https://github.com/auditmos/tstack-on-cf/commit/d8d49afb7376ac6b3aeb642feb38ee4e36a49b2e))
* **api:** an AppError whose status is not 400-599 is a logged generic 500 ([d416b6e](https://github.com/auditmos/tstack-on-cf/commit/d416b6e65916e24facbb062a95d1f03ed066b938))
* **components:** the root catch boundary logs nothing ([c0a9682](https://github.com/auditmos/tstack-on-cf/commit/c0a968268899606e38999aaedfb32b5eb1502aa1))
* **core:** serverFnErrors lets through only an AppError with a 400-599 status ([99cd9cf](https://github.com/auditmos/tstack-on-cf/commit/99cd9cf52faf054f75094d2a048f70048ea1be90))
* **demo:** no raw console line in components, and the logging test scans them ([6281f45](https://github.com/auditmos/tstack-on-cf/commit/6281f4581038dd0b427775fed1834b2702b47409))

## [2.4.4](https://github.com/auditmos/tstack-on-cf/compare/v2.4.3...v2.4.4) (2026-12-17)


### Bug Fixes

* **api:** an AppError's empty-string field stays in the body ([bc71057](https://github.com/auditmos/tstack-on-cf/commit/bc71057c4b15ab9109b7e5b9dec0f3620f0922c6))

## [2.4.3](https://github.com/auditmos/tstack-on-cf/compare/v2.4.2...v2.4.3) (2026-12-17)


### Bug Fixes

* **api:** an HTTPException with nothing to say answers its status text, and keeps only a string field ([72b7130](https://github.com/auditmos/tstack-on-cf/commit/72b71304e0ee10ba3f7ca01a0794ed729ef1d63e))
* **core:** redaction finds every secret form on the original text and drops a failed query's parameters ([2e27125](https://github.com/auditmos/tstack-on-cf/commit/2e27125f9ea10fb927ed8bb3f69b40b318655a17))

## [2.4.2](https://github.com/auditmos/tstack-on-cf/compare/v2.4.1...v2.4.2) (2026-12-17)


### Bug Fixes

* **lint:** [@ts-ignore](https://github.com/ts-ignore) fails lint, as general.md says ([#48](https://github.com/auditmos/tstack-on-cf/issues/48)) ([73f69bb](https://github.com/auditmos/tstack-on-cf/commit/73f69bbc5cb4693244fa71416a4f4e9008ec2a92))

## [2.4.1](https://github.com/auditmos/tstack-on-cf/compare/v2.4.0...v2.4.1) (2026-12-17)


### Bug Fixes

* **server-fn:** a failure while a guarded iterable makes its iterator goes through onFailure ([#56](https://github.com/auditmos/tstack-on-cf/issues/56)) ([446f303](https://github.com/auditmos/tstack-on-cf/commit/446f303e368e98acd577d9fda77553aaecb17fa2))
* **server-fn:** a getter that throws while the result is walked is handled like a throw ([#56](https://github.com/auditmos/tstack-on-cf/issues/56)) ([874fa38](https://github.com/auditmos/tstack-on-cf/commit/874fa3856bdffa0fc4b1118378252c41137ce3c3))
* **server-fn:** a guarded iterable's step is done when its done is truthy ([#56](https://github.com/auditmos/tstack-on-cf/issues/56)) ([c7f3011](https://github.com/auditmos/tstack-on-cf/commit/c7f3011f11b814d53341a62ff8fdf0dd2123c80e))
* **server-fn:** a sync iterable's first failure is its last step ([#56](https://github.com/auditmos/tstack-on-cf/issues/56)) ([4cc1188](https://github.com/auditmos/tstack-on-cf/commit/4cc1188ea8f7f126d9a34740a06562a1f2506611))
* **server-fn:** a wrapper reads its source's Symbol.iterator on the source itself ([#57](https://github.com/auditmos/tstack-on-cf/issues/57)) ([5eae15a](https://github.com/auditmos/tstack-on-cf/commit/5eae15a3a89ffd510960b4e1597e01a151dfe758))
* **server-fn:** an array with Symbol.asyncIterator reaches the client as an array ([#57](https://github.com/auditmos/tstack-on-cf/issues/57)) ([dd5cb2e](https://github.com/auditmos/tstack-on-cf/commit/dd5cb2eee4f09314efe1519e22b6707fa0c5125e))
* **server-fn:** an async iterable failing to make its iterator after the first record fails only its iteration ([#57](https://github.com/auditmos/tstack-on-cf/issues/57)) ([bd69927](https://github.com/auditmos/tstack-on-cf/commit/bd69927ab27ae8640716140181cb0ccdd02313b4)), closes [#56](https://github.com/auditmos/tstack-on-cf/issues/56)
* **server-fn:** an async iterable's wrapper keeps its source's Symbol.asyncDispose ([#57](https://github.com/auditmos/tstack-on-cf/issues/57)) ([3dc7e3f](https://github.com/auditmos/tstack-on-cf/commit/3dc7e3f0a4556cf30038ba487a09ad4b0698f897))
* **server-fn:** an iterable whose wrapper could not be built fails at every place that reaches it ([#56](https://github.com/auditmos/tstack-on-cf/issues/56)) ([20989fa](https://github.com/auditmos/tstack-on-cf/commit/20989faf4c9735e530e6440fab1ffde0a1a242a6))
* **server-fn:** guard sync iterables in a server function's result like async ones ([#56](https://github.com/auditmos/tstack-on-cf/issues/56)) ([58ee0be](https://github.com/auditmos/tstack-on-cf/commit/58ee0be9bd2e532b4d9760e26e16eb1304627ad4))
* **server-fn:** leave alone what seroval sends by its class, as its parse order says ([#56](https://github.com/auditmos/tstack-on-cf/issues/56)) ([4f688a7](https://github.com/auditmos/tstack-on-cf/commit/4f688a7dc9812bb277e0aefb7772130344544bd1))
* **theme:** a ui-theme <html> cannot take as a class leaves the error page up ([#58](https://github.com/auditmos/tstack-on-cf/issues/58)) ([f35fddb](https://github.com/auditmos/tstack-on-cf/commit/f35fddb4cc9a4e0d7479f609a30ec3fdd9ab1b33))
* **theme:** the root error page follows the chosen theme ([#58](https://github.com/auditmos/tstack-on-cf/issues/58)) ([5565342](https://github.com/auditmos/tstack-on-cf/commit/55653428ef5b8158d81547f0bc3bd29b98bda5f6))

# [2.4.0](https://github.com/auditmos/tstack-on-cf/compare/v2.3.0...v2.4.0) (2026-12-17)


### Bug Fixes

* **api:** an HTTPException's prepared headers keep cookies, Vary and the request id ([#54](https://github.com/auditmos/tstack-on-cf/issues/54)) ([3b28219](https://github.com/auditmos/tstack-on-cf/commit/3b282199a4a8eb8cb690f1d001ca83b4f2551acd))
* **db:** an unset database setting counts as one without a value ([#51](https://github.com/auditmos/tstack-on-cf/issues/51)) ([3e9ebe9](https://github.com/auditmos/tstack-on-cf/commit/3e9ebe902e0bacdb323658f95afbe5f551099053))
* **db:** the readiness check logs any rejection without throwing ([#51](https://github.com/auditmos/tstack-on-cf/issues/51)) ([6a9b078](https://github.com/auditmos/tstack-on-cf/commit/6a9b0782f2fd5876f021120310ea02771643e7de))
* **db:** the seed script opens its connection like getDb, so neon()'s message never prints ([#51](https://github.com/auditmos/tstack-on-cf/issues/51)) ([c45befa](https://github.com/auditmos/tstack-on-cf/commit/c45befa2e155a83a146b0d81f0d077dc26e09597))
* **server-fn:** a copied object and an iterable's wrapper keep the well-known symbols seroval sends ([#52](https://github.com/auditmos/tstack-on-cf/issues/52)) ([3968a48](https://github.com/auditmos/tstack-on-cf/commit/3968a480c58dfa17ea0ee96bb1a908efbb1a89ee))
* **server-fn:** a delivered value whose walk throws is handled like a failure, never sent raw ([#52](https://github.com/auditmos/tstack-on-cf/issues/52)) ([3a9b4db](https://github.com/auditmos/tstack-on-cf/commit/3a9b4dbbc49f41868d1ec40398523fe0c48281b6))
* **server-fn:** a wrapped async iterable passes each step on as its source gives it ([#52](https://github.com/auditmos/tstack-on-cf/issues/52)) ([25c3f59](https://github.com/auditmos/tstack-on-cf/commit/25c3f59f391382bd6b6541d2a681e3e52a280489))
* **server-fn:** an async iterable's own properties are walked too, so a promise among them is guarded ([#52](https://github.com/auditmos/tstack-on-cf/issues/52)) ([de0cc90](https://github.com/auditmos/tstack-on-cf/commit/de0cc905ecc56d7612cf76af9a6eeb304bd9f555))
* **server-fn:** the walk records an object's holders in linear time, however often it is referenced ([#52](https://github.com/auditmos/tstack-on-cf/issues/52)) ([3f241b5](https://github.com/auditmos/tstack-on-cf/commit/3f241b595043c359dacc2c6fc4f419b50dd759d0))


### Features

* **api:** every 404 apiHono answers is the contract's error body ([#53](https://github.com/auditmos/tstack-on-cf/issues/53)) ([bd9cdbf](https://github.com/auditmos/tstack-on-cf/commit/bd9cdbf40c795c521656bf5d4d57d95125186d8c))
* **core:** logUnhandledError redacts each secret's percent-encoded form too ([#51](https://github.com/auditmos/tstack-on-cf/issues/51)) ([63dadfe](https://github.com/auditmos/tstack-on-cf/commit/63dadfe0b6fa9c50d4fcf4fcb26670cca8f2175e))
* **db:** invalid database settings fail at first getDb, not in initDatabase ([#51](https://github.com/auditmos/tstack-on-cf/issues/51)) ([e9a90a2](https://github.com/auditmos/tstack-on-cf/commit/e9a90a2d503ae5bd4991612c6482fbca1f5266a5))
* **db:** one connectionString builder encodes the username and password ([#51](https://github.com/auditmos/tstack-on-cf/issues/51)) ([32af0f4](https://github.com/auditmos/tstack-on-cf/commit/32af0f4c4f5dfe6b64ab73906ff51945a79e3ba0))
* **db:** the readiness log redacts the env's secrets raw and encoded ([#51](https://github.com/auditmos/tstack-on-cf/issues/51)) ([7ff5894](https://github.com/auditmos/tstack-on-cf/commit/7ff5894df375860d23ba0faf4f2aacb6b9f12afb))
* **server-fn:** a promise in a server function's result that rejects is handled like a throw ([#52](https://github.com/auditmos/tstack-on-cf/issues/52)) ([c0aabe6](https://github.com/auditmos/tstack-on-cf/commit/c0aabe61f2c3aba4aa813af80ac4010e0934bd47))
* **server-fn:** a ReadableStream in a server function's result that errors is handled like a throw ([#52](https://github.com/auditmos/tstack-on-cf/issues/52)) ([9da4914](https://github.com/auditmos/tstack-on-cf/commit/9da4914bec87a0b7819315f646fbc370436799d8))
* **server-fn:** an async iterable in a server function's result that throws is handled like a throw ([#52](https://github.com/auditmos/tstack-on-cf/issues/52)) ([49b9479](https://github.com/auditmos/tstack-on-cf/commit/49b947981f6928bcab16eb5324ce072535241e2f))

# [2.3.0](https://github.com/auditmos/tstack-on-cf/compare/v2.2.0...v2.3.0) (2026-12-16)


### Bug Fixes

* **core:** examplefunction's validator lives in its own module, so Zod stays off the landing page ([#47](https://github.com/auditmos/tstack-on-cf/issues/47)) ([1629883](https://github.com/auditmos/tstack-on-cf/commit/1629883e025d944adf56efa9f0ce22dc08f31d7d))
* **core:** one requestId per request, also when a server function calls another ([#47](https://github.com/auditmos/tstack-on-cf/issues/47)) ([a9e45a7](https://github.com/auditmos/tstack-on-cf/commit/a9e45a7cfe5013454cb661929f20ed5d436c52ec))
* **core:** serverFnErrors logs and replaces a thrown null, "", 0, false or NaN ([#47](https://github.com/auditmos/tstack-on-cf/issues/47)) ([19c691e](https://github.com/auditmos/tstack-on-cf/commit/19c691e7d30a881e436434c0cd2af44a24801733))
* **core:** the unhandled_error logger never throws, whatever an error's fields hold ([#46](https://github.com/auditmos/tstack-on-cf/issues/46)) ([5a9bd64](https://github.com/auditmos/tstack-on-cf/commit/5a9bd64efc05e71bb174d760f1d44dfa3936440f))


### Features

* **api:** an HTTPException keeps its prepared JSON body's error, code and fields ([#45](https://github.com/auditmos/tstack-on-cf/issues/45)) ([b57f716](https://github.com/auditmos/tstack-on-cf/commit/b57f716524b1b8824b89e179602f4e8b53511803))
* **api:** an HTTPException's body carries the code for its status ([#45](https://github.com/auditmos/tstack-on-cf/issues/45)) ([ccc95bd](https://github.com/auditmos/tstack-on-cf/commit/ccc95bdecc62b4834a3bfba6000bd4ae43d0d5fe))
* **api:** an unexpected error logs one unhandled_error record with method, route and error ([#46](https://github.com/auditmos/tstack-on-cf/issues/46)) ([c4791e0](https://github.com/auditmos/tstack-on-cf/commit/c4791e077ffced90aed4b12040551957d313527d))
* **api:** log an HTTPException of status 500+ under its class name; never an AppError ([#46](https://github.com/auditmos/tstack-on-cf/issues/46)) ([3be01a2](https://github.com/auditmos/tstack-on-cf/commit/3be01a2baa9f4a61ac92b27760f392962500307e))
* **api:** the generic 500 carries code INTERNAL ([#45](https://github.com/auditmos/tstack-on-cf/issues/45)) ([23d919b](https://github.com/auditmos/tstack-on-cf/commit/23d919b737e038cd7f5956bf3bde88d689c1111f))
* **api:** the unhandled_error record redacts the Worker's secret values of 8+ characters ([#46](https://github.com/auditmos/tstack-on-cf/issues/46)) ([72a319f](https://github.com/auditmos/tstack-on-cf/commit/72a319fe83344fadaeae65f394f164ff9b03752c))
* **core:** a thrown non-Error logs as NonError, and an Error without a stack omits it ([#46](https://github.com/auditmos/tstack-on-cf/issues/46)) ([679f134](https://github.com/auditmos/tstack-on-cf/commit/679f134795c49b4d9e419269cacf35b78f6d4836))
* **core:** AppError carries requestId, and appErrorAdapter round-trips it through Start's serializer ([#47](https://github.com/auditmos/tstack-on-cf/issues/47)) ([01a9c7b](https://github.com/auditmos/tstack-on-cf/commit/01a9c7bd681107a6b57539cdf7a9e1ca28273a51))
* **core:** examplefunction validates with parseRequest, so bad input is a 400 VALIDATION with its field ([#47](https://github.com/auditmos/tstack-on-cf/issues/47)) ([e0612e6](https://github.com/auditmos/tstack-on-cf/commit/e0612e6eaf03a68e88d977c23cdd510f1160387e))
* **core:** serverFnErrors, one boundary that logs and replaces what a server function throws unexpectedly ([#47](https://github.com/auditmos/tstack-on-cf/issues/47)) ([1483f94](https://github.com/auditmos/tstack-on-cf/commit/1483f94f0dcf284d9bb5e6ca7c5a8403aec12152))
* **errors:** the contract's eight core error codes ([#45](https://github.com/auditmos/tstack-on-cf/issues/45)) ([add2592](https://github.com/auditmos/tstack-on-cf/commit/add25929b49d498c648a97a7c5536eccb83bdf14))
* **start:** register serverFnErrors and appErrorAdapter in src/start.tsx ([#47](https://github.com/auditmos/tstack-on-cf/issues/47)) ([ba2fb87](https://github.com/auditmos/tstack-on-cf/commit/ba2fb872084348c3ef50c4c6cc83a2e57a4aa49f))

# [2.2.0](https://github.com/auditmos/tstack-on-cf/compare/v2.1.0...v2.2.0) (2026-12-16)


### Features

* show request id on client errors; upgrade Biome to 2.6.8 ([1a542ce](https://github.com/auditmos/tstack-on-cf/commit/1a542ce4f627720cdb81d0138513a5cc00a6c116))

# [2.1.0](https://github.com/auditmos/tstack-on-cf/compare/v2.0.3...v2.1.0) (2026-12-16)


### Features

* **api:** request ids, one error renderer, services returning Result ([39ecc9e](https://github.com/auditmos/tstack-on-cf/commit/39ecc9e9d9f1795b6a2aa2c386b81e16ed7252f9))

## [2.0.3](https://github.com/auditmos/tstack-on-cf/compare/v2.0.2...v2.0.3) (2026-12-16)

## [2.0.2](https://github.com/auditmos/tstack-on-cf/compare/v2.0.1...v2.0.2) (2026-11-24)


### Performance Improvements

* preload client data and enforce bundle budgets ([860f6e3](https://github.com/auditmos/tstack-on-cf/commit/860f6e388d6fb54971cafc9b597fa246c7ddb02a))

## [2.0.1](https://github.com/auditmos/tstack-on-cf/compare/v2.0.0...v2.0.1) (2026-11-24)


### Bug Fixes

* **ci:** cap the compat-date bump at what the installed workerd supports ([81e893c](https://github.com/auditmos/tstack-on-cf/commit/81e893c3725291217035669a8f2295b742ca1305))

# [2.0.0](https://github.com/auditmos/tstack-on-cf/compare/v1.9.3...v2.0.0) (2026-10-05)


### Features

* **api:** wrap responses in { data }, return 204 on delete ([d771f99](https://github.com/auditmos/tstack-on-cf/commit/d771f99afe1383ace6fd87061ebb9449c222c696))


### BREAKING CHANGES

* **api:** GET /api/clients/:id, POST and PUT return { data: client }
instead of the bare client; DELETE returns 204 with no body instead of
{ success: true }.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>

## [1.9.3](https://github.com/auditmos/tstack-on-cf/compare/v1.9.2...v1.9.3) (2026-10-05)


### Bug Fixes

* **errors:** throw named errors, and tell the form which field failed ([c01399f](https://github.com/auditmos/tstack-on-cf/commit/c01399f690b904f934b821d72d71b1ce27304dca))

## [1.9.2](https://github.com/auditmos/tstack-on-cf/compare/v1.9.1...v1.9.2) (2026-09-29)


### Bug Fixes

* **deps:** keep taze from moving the Node pin ([0276cd2](https://github.com/auditmos/tstack-on-cf/commit/0276cd25e1306d1bfa2bf52d4bf82071758945ab))
* **init:** rename the template's name in the docs too ([16c9894](https://github.com/auditmos/tstack-on-cf/commit/16c9894224e196c326d26856195c0bc06543b682)), closes [#41](https://github.com/auditmos/tstack-on-cf/issues/41)

## [1.9.1](https://github.com/auditmos/tstack-on-cf/compare/v1.9.0...v1.9.1) (2026-08-28)


### Bug Fixes

* **deploy:** select the wrangler env with CLOUDFLARE_ENV, not vite --mode ([7113c6c](https://github.com/auditmos/tstack-on-cf/commit/7113c6c8b757c0f64ff1bcdee5b6a398381e332c))
* **test:** give the component project a working localStorage ([0acf0c1](https://github.com/auditmos/tstack-on-cf/commit/0acf0c13804b3fb7becfa4b6fab70042bb6fc54c))

# [1.9.0](https://github.com/auditmos/tstack-on-cf/compare/v1.8.0...v1.9.0) (2026-08-08)


### Features

* **cloudflare:** give the Worker config a stated posture ([aae03ea](https://github.com/auditmos/tstack-on-cf/commit/aae03eace37ce7e32bf9b870c67e5748aedf826c)), closes [#29](https://github.com/auditmos/tstack-on-cf/issues/29) [#32](https://github.com/auditmos/tstack-on-cf/issues/32)

# [1.8.0](https://github.com/auditmos/tstack-on-cf/compare/v1.7.1...v1.8.0) (2026-08-08)


### Features

* **docs:** make the requirements directory real and dead pointers fatal ([76ba5c1](https://github.com/auditmos/tstack-on-cf/commit/76ba5c1001ab3f704036465aec5b4ee7f1b61881)), closes [#25](https://github.com/auditmos/tstack-on-cf/issues/25) [#29](https://github.com/auditmos/tstack-on-cf/issues/29)

## [1.7.1](https://github.com/auditmos/tstack-on-cf/compare/v1.7.0...v1.7.1) (2026-08-07)


### Bug Fixes

* **ci:** stop the major-upgrade report from silently under-reporting ([75f8b90](https://github.com/auditmos/tstack-on-cf/commit/75f8b906bb31f691ce723367a4b3e1a091f87fa7)), closes [#28](https://github.com/auditmos/tstack-on-cf/issues/28)

# [1.7.0](https://github.com/auditmos/tstack-on-cf/compare/v1.6.0...v1.7.0) (2026-08-07)


### Features

* **api:** document where authentication attaches, and say the demo has none ([9bb2248](https://github.com/auditmos/tstack-on-cf/commit/9bb2248b3133f62eb52bab0109f29da022f4f387)), closes [#26](https://github.com/auditmos/tstack-on-cf/issues/26)

# [1.6.0](https://github.com/auditmos/tstack-on-cf/compare/v1.5.5...v1.6.0) (2026-08-07)


### Features

* **cf:** declare required secrets in wrangler config ([b7e3ff1](https://github.com/auditmos/tstack-on-cf/commit/b7e3ff10f1147f1f7852d895ab4334a070b18074)), closes [#23](https://github.com/auditmos/tstack-on-cf/issues/23)

## [1.5.5](https://github.com/auditmos/tstack-on-cf/compare/v1.5.4...v1.5.5) (2026-07-22)


### Bug Fixes

* **ci:** stop pre-push hook from breaking automated pushes ([11e1113](https://github.com/auditmos/tstack-on-cf/commit/11e1113f773983342dcaa460703fcc2bfae46243))

## [1.5.4](https://github.com/auditmos/tstack-on-cf/compare/v1.5.3...v1.5.4) (2026-05-26)


### Bug Fixes

* **api:** route bare /api to Hono ([#13](https://github.com/auditmos/tstack-on-cf/issues/13)) ([757b9b5](https://github.com/auditmos/tstack-on-cf/commit/757b9b548eef08c19165340c8cdf0f1a4c2bac39))

## [1.5.3](https://github.com/auditmos/tstack-on-cf/compare/v1.5.2...v1.5.3) (2026-05-26)

## [1.5.2](https://github.com/auditmos/tstack-on-cf/compare/v1.5.1...v1.5.2) (2026-05-26)


### Bug Fixes

* **api:** remove dead CLOUDFLARE_ENV fallback in health endpoint ([#11](https://github.com/auditmos/tstack-on-cf/issues/11)) ([2962457](https://github.com/auditmos/tstack-on-cf/commit/2962457d40313ada0d67148d9cf71295cc806ac8))

## [1.5.1](https://github.com/auditmos/tstack-on-cf/compare/v1.5.0...v1.5.1) (2026-05-26)


### Bug Fixes

* **db:** log structured error when checkDatabase() fails ([#10](https://github.com/auditmos/tstack-on-cf/issues/10)) ([c070cec](https://github.com/auditmos/tstack-on-cf/commit/c070cec2074c5a6036a1b6bc3ee0bf6ad76d29ba))

# [1.5.0](https://github.com/auditmos/tstack-on-cf/compare/v1.4.1...v1.5.0) (2026-05-26)


### Features

* **deploy:** add env.staging/env.production wrangler blocks + deploy scripts ([#8](https://github.com/auditmos/tstack-on-cf/issues/8)) ([5570160](https://github.com/auditmos/tstack-on-cf/commit/5570160c4979ad81c7df0635ccf5b869346bc927))

## [1.4.1](https://github.com/auditmos/tstack-on-cf/compare/v1.4.0...v1.4.1) (2026-05-26)

# [1.4.0](https://github.com/auditmos/tstack-on-cf/compare/v1.3.0...v1.4.0) (2026-05-26)


### Features

* **api:** wire global Hono onError handler ([#9](https://github.com/auditmos/tstack-on-cf/issues/9)) ([2a8bd39](https://github.com/auditmos/tstack-on-cf/commit/2a8bd394fb8c18cd063b3b396c35552b053ef5ba))

# [1.3.0](https://github.com/auditmos/tstack-on-cf/compare/v1.2.1...v1.3.0) (2026-05-26)


### Features

* **cf:** enable Workers observability with sampling ([#7](https://github.com/auditmos/tstack-on-cf/issues/7)) ([805213e](https://github.com/auditmos/tstack-on-cf/commit/805213e8b013c24213d21d447d060766be95b2fa))

## [1.2.1](https://github.com/auditmos/tstack-on-cf/compare/v1.2.0...v1.2.1) (2026-05-25)


### Bug Fixes

* **security:** move DATABASE_* out of wrangler vars ([#5](https://github.com/auditmos/tstack-on-cf/issues/5)) ([da254b1](https://github.com/auditmos/tstack-on-cf/commit/da254b1302612643b2f770350f6094693e85f4b2))

# [1.2.0](https://github.com/auditmos/tstack-on-cf/compare/v1.1.0...v1.2.0) (2026-05-05)


### Features

* add init-project script for onboarding fresh clones ([82be9c8](https://github.com/auditmos/tstack-on-cf/commit/82be9c81ff03732b0655b0087139eb0b18d67b1c))

# [1.1.0](https://github.com/auditmos/tstack-on-cf/compare/v1.0.0...v1.1.0) (2026-04-09)


### Features

* add claude rules, agents, error infra, remove demo endpoint ([136b6a9](https://github.com/auditmos/tstack-on-cf/commit/136b6a90dda0c5ef70aa585161756803af0d70da))
* add clients CRUD UI, hooks, initial migration ([cc0e826](https://github.com/auditmos/tstack-on-cf/commit/cc0e8269163c5ef7ea82ed97cff4035b4444f7d7))
* add Neon PostgreSQL + Drizzle ORM database layer ([6de059a](https://github.com/auditmos/tstack-on-cf/commit/6de059a5483ade15f356ef6155e6967a5a20e376))

# 1.0.0 (2026-03-16)


### Bug Fixes

* specify packageManager for pnpm action-setup ([03ce86c](https://github.com/auditmos/tstack-on-cf/commit/03ce86ce7c313943d5bda304d036b8252d7ce08f))
