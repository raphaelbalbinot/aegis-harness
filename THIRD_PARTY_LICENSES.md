# Third-Party Licenses & Notices

This project (`aegis-harness`) is licensed under the **MIT License** (see [LICENSE](./LICENSE)).

It redistributes offline fallback snapshots of third-party Agent Skills under `skills/fallback-cache/` (pinned by immutable commit SHA in `sources.manifest.json`). Each upstream repository retains its own copyright and original permissive license as detailed below.

## Upstream Skill Repositories

| Upstream ID | Repository | License (SPDX) | Pinned Commit |
| :--- | :--- | :--- | :--- |
| `addyosmani-agent-skills` | https://github.com/addyosmani/agent-skills | MIT | `57d90c8b288b6d87787e6451f24af6e095ef4488` |
| `addyosmani-web-quality` | https://github.com/addyosmani/web-quality-skills | MIT | `afa8da942115f2961fdbfa80807ea0b232ff6c00` |
| `googlechrome-modern-web-guidance` | https://github.com/GoogleChrome/modern-web-guidance | Apache-2.0 | `583b65a74d801452949eee62242c1e432b804b1e` |
| `vercel-web-interface-guidelines` | https://github.com/vercel-labs/web-interface-guidelines | MIT | `434b7f91364665f2f733b310ec54809bf8f37937` |
| `impeccable-ux` *(UX reference modules)* | https://github.com/pbakaus/impeccable | Apache-2.0 | `ad1290b19b57d041fdf090c9bee0cdfd4fce32a3` |
| `google-mantis` | https://github.com/google/mantis | Apache-2.0 | `7cace0a17d429414b977ca76057a9913b759ab47` |
| `hallmark` | https://github.com/nutlope/hallmark | MIT | `04977e15f3dfd6ee4b74c887dac3eb52665d6c92` |
| `safe-anything` | https://github.com/erkamyaman/safe-anything | MIT | `3e804d8bd96ef9a61eaa5cb9408e963a4ab9d5f4` |
| `google-gemini-demolab` | https://github.com/google-gemini/demolab | Apache-2.0 | `6a5e364114af46a31afd64f833a41e3d83271da6` |
| `anthropics-skills` (`skill-creator`) | https://github.com/anthropics/skills | Apache-2.0 *(per-skill `LICENSE.txt`)* | `c82f95bc9d46711013adb11f692bcd915f559ce0` |
| `timescale-pg-aiguide` | https://github.com/timescale/pg-aiguide | Apache-2.0 | `1aef6e452b97fae580d57677a807fd0d601ddc7b` |
| `mariadb-skills` | https://github.com/mariadb/skills | MIT | `5895ef8da1908d5b438d8ccb48653bcecedc090a` |
| `planetscale-database-skills` | https://github.com/planetscale/database-skills | MIT | `f6ed002d03084cb39c01d1d58904d47a36f5322a` |
| `prisma-skills` | https://github.com/prisma/skills | MIT | `8bc720f16102b3acce16e789c027f19b26492e87` |
| `firebase-agent-skills` | https://github.com/firebase/agent-skills | Apache-2.0 | `2651897b88c2dd3313f4f1b348d46f42ec0b420f` |
| `mattpocock-engineering` | https://github.com/mattpocock/skills | MIT | `b2fb44151ea2afdfc7a15b5928eff495285e2dc4` |
| `mattpocock-productivity` | https://github.com/mattpocock/skills | MIT | `b2fb44151ea2afdfc7a15b5928eff495285e2dc4` |

---

## License Texts & Notices

### MIT License (applies to MIT-licensed upstreams above)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

### Apache License, Version 2.0 (applies to Apache-2.0-licensed upstreams above)

Licensed under the Apache License, Version 2.0 (the "License"); you may not use these files except in compliance with the License. You may obtain a copy of the License at:

https://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software distributed under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. See the License for the specific language governing permissions and limitations under the License.

### Bundled Sub-Vendor Notices

- `skills/fallback-cache/anthropics-skills/skill-creator/LICENSE.txt` — Apache License 2.0 (Anthropic, PBC)
- `skills/fallback-cache/vercel-web-interface-guidelines/web-interface-guidelines/LICENSE` — MIT License (Vercel, Inc.)
- `skills/fallback-cache/impeccable-ux/impeccable-ux/LICENSE` — Apache License 2.0 (Paul Bakaus / Impeccable UX reference modules)
