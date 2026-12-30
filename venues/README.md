# Lists of places

Optional. A venue that uses Duelna adds itself at `/manage/new` and needs nothing here. These files put other places on the map, with a number to call.

The app reads them at every start, for each city in its database:

| File | What |
| --- | --- |
| `<city>_venues.json` | Places to call. The fields are in `sample_venues.json`; only `id` and `name` are needed. |
| `<city>_courts.json` | How many courts they have, so they can be drawn. As in `sample_courts.json`. |
| `<city>_public.json` | Courts that belong to everybody. As in `sample_public.json`. |

`<city>` is the short name, such as `amman`. The `sample_` files are made up. They load for Amman in the demo and on a test site, never in production. A venue that looks after its own page is never changed by a file.

`npm run import -- my_list.json <city>` loads a list once. Real lists hold people's numbers: keep them out of a public repository, and check the law in your country before you write to anybody.
