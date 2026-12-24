# Product rules (answered by the first-principles review, 2026-12-22)

The user asked for open questions to be answered this way while they are away. These are the recommended choices.

## Code and cart
1. One random private code (at least 128 bits) opens one cart and its one order. Without an account it cannot be recovered, and whoever gets it reads that. An account can give a purchase that was started in it a new code: see Account.
2. Buyers set a quantity rather than add to it. Repeating a call changes nothing, and 0 removes the line.
3. Digital: quantity 0 or 1. Physical: a whole number up to current stock; above that, refuse and say how many are left. Service: one time per service; choosing another replaces it.
4. Never ask for or store a name, email, address or note.

## Catalog
A product can be no longer for sale. Then the shop does not show it, in a list or on a product page, and nobody can put it in a cart. An area with nothing for sale is not shown either. A cart or an order that already holds it goes on as before: its quantity or time can still be changed, and it can be paid and received.

The five general products are plain and fit any shop: an e-book, a notebook, a mug, a class and a consultation. The earlier ones, about mending, are no longer for sale. All other products are in an area of the category Bioscience: see "Bioscience" below.

**Product page:** every product for sale has one, and `get_product` gives an agent the same: name, type, price, stock, description, facts, any warning, how, when and where the buyer receives it, and the terms. Buying works without it. But only here does an agent see what else a product needs, so the tools tell it to look here before it fills the cart, and to tell the buyer.

**Facts:** at most eight per product, with fixed names, so that products can be compared. Physical: Contents, Material, Size, Weight and, if it matters, Keep at and Also needed: what the buyer must have already. Digital: Format, Length, Language. Service: Duration, People, Bring, You leave with. A product in an area starts with Group and, where people use another name for it, Also called. Bring always names the purchase code too, because the buyer shows it there. The sizes and weights of the sample products are made up, like the places.

**Warning:** a danger, a limit on use, or both, only for a product that needs it. It is on the product page, in `find_products` and `get_product`, and in the notices before payment. The five general products have none. Only the five general products have a card with a button to buy. Before one of them gets a warning, its card must show it in full, right above the button. Every other product is a row that opens its product page, where the warning stands above the button.

**Known limit of warnings:** the notices show each warning as it is now, but a payment does not check whether a warning changed after the checkout. So a buyer who has an order open while an update of the shop adds or corrects a warning can pay without having seen the new text. A product that needs a warning therefore has it from the day it is first sold. Solve this before the shop is hosted or shared with anyone.

**Corrected texts:** at each start the shop writes the name, description, facts, warning and area of its sample products again, and the name and line of each area. Prices, stock, files and places stay, and an order keeps the names it was checked out with.

## Bioscience
The owner asked for one category with the products, files and services that shops for laboratories have. It is the one exception to "General purpose, no theme" in `CLAUDE.md`. It has no brand and no story either, and the landing page never names it: a buyer finds it on Products.

**What goes in it:** one product for each kind of product that such shops have, 461 in all, in 14 areas. The texts, prices, sizes and files are our own, without a brand or a catalogue number of others. It is built one area at a time. These are there now:

| Area | `area_id` | Type | Products |
| --- | --- | --- | --- |
| Labware and teaching | `labware` | Physical | 44 |
| Lab guides and templates | `lab-files` | Digital | 22 |

**An area** holds products of one type, at most 60, because one answer of `find_products` never holds more.

**Finding a product:** `find_products` without input gives the five general products, the areas, and how many products it does not show. With an `area_id` it gives the products of that area. On the page, Products has a row that leads to the areas. There is no search by words yet, so no text may promise it.

**Rules for each product**
- **Physical:** the smallest real version, so that one person can carry it from a pickup point. It shows its weight, at most 25 kg.
- **Digital:** a complete plain text file. When its group could suggest more than a text, such as software, a video or a course, the description says what it is not.
- **Harmless:** the version with the least danger, and a warning where some danger is left. No product tells a person something about their own health.

**Warnings** come from one list of texts, each with a code such as `HOT`. A product has at most two, the danger first.

**To add an area:** its products as one file in `database/bioscience/`, its line in `database/bioscience-products.ts`, and the text of each digital product in `database/bioscience/files/`. Then the table above, and the numbers in `tests/areas.test.ts`. `npm test` checks every product against these rules. Only a reader can tell whether a product is harmless and has the right warning.

**Left out for now:** 19 of the 480 kinds that were found. The shop sells to anybody without a name, so it cannot check a permit or an ethics approval. An animal or synthetic stand-in under the name of a human product would not be honest. Only the owner can decide to add them.
- **From people (14):** human primary cells, induced stem cells, human whole blood, mixed human immune cells, isolated human immune cells, white cell concentrates, human plasma, human serum, human red blood cells, human cord blood, human bone marrow, blood from patients, human tissue samples, and the service human sample sourcing.
- **To make viruses (3):** virus packaging kits, virus purification and titer kits, and the service virus packaging.
- **With a permit only (2):** oxidisers and restricted salts, and controlled drug standards.

## Checkout
5. An empty cart is refused. A physical line needs a valid pickup point (fixed list of three made-up ones). The buyer chooses it, so an agent that buys for somebody asks them. Without physical lines, none is asked for or stored.
6. Checkout refuses lines that are already unavailable, but reserves nothing.
7. It copies prices in whole cents. The total is the sum of the lines, with no added fees (tax and delivery included).
8. Order states are `awaiting_payment` and `paid`. Unpaid orders do not expire.
9. While unpaid, the cart can change. Payment is then refused until the buyer checks out again, which replaces the order's lines and total. Once paid, the cart is closed.

## Payment
10. Payment approves unless the caller asks for a simulated decline.
11. One transaction takes all stock and times and marks the order paid, or changes nothing.
12. On a decline, missing stock, or a taken or past time: nothing is charged or taken, and the order stays `awaiting_payment`. The answer names the problem line and the next step.
13. Paying a paid order returns the same result and takes nothing more.
14. With one item left and two payments at once, exactly one succeeds. Stock never goes below 0. The same holds for a service time.

## Receive (only after payment)
15. Digital: the connector returns the file content itself, as often as asked.
16. Physical: `on_its_way` -> `ready_for_pickup` -> `collected`. `ready_at` is payment time plus 60 seconds, adjustable for tests, worked out on reading (no background job). Collecting early is refused and shows `ready_at`. Collecting twice returns the first `collected_at`. Collecting is simulated: `collect_parcel` stands for the buyer picking the parcel up, so an agent calls it only when the buyer says to. All physical lines travel as one parcel.
17. Service: the line is `booked` at payment and shows the time, the place and "show your code". It is `finished` once its hour is over.
18. Each order line shows its type, its status and the next action.

## Tracking
Every paid order has a payment ID, made when it is paid. It answers one question: how far is this order? It can be shared, because it can only look, and the buyer reads first what it shows. It never opens anything: that takes the purchase code or the account.

- **It looks like** `PAY-7K3M-9QTX-2BHD-W5RN`: 16 random characters, never I, L, O or U. Nobody can guess one. Only its letters and digits count, so capitals, spaces, dashes and anything pasted along, such as a full stop, do not matter. O counts as 0, and I and L count as 1.
- **It shows** when the order was paid, and per item the name, type, quantity and status, with the pickup point and the times of a parcel, and the time and place of a service.
- **It never shows or does** anything else: no purchase code, prices, files, download links, collecting or changing.
- **Buyers get it** with the paid order. Orders from before it existed have one too.
- **Every wrong value gets the same answer:** "No paid order has this payment ID. Check it and try again."
- An agent does the same with `track_order`.

## Account
Decided by the owner: a buyer can keep one thing that opens every purchase, on any device and through any agent. An account is optional and only eight words: no name, no email. Whoever has the words has everything in it.

- **The shop picks the words,** at random, from the public English list of BIP 39 (2,048 words). Buyers never choose them: a choice that is taken would hand over the account of somebody else. If a set exists already, the shop draws again and says nothing about it.
- **It is a key ring.** Each purchase has its own code, which is what a buyer shows at a booking. Whoever has a code can add that purchase to their own account, so a purchase can be in more than one. Only a new code takes it out of the others.
- **Reading the words:** only letters count, so capitals, numbers, commas and line breaks do not matter. The order does.
- **Every wrong set gets the same answer:** "These words do not open an account." It never says which word is wrong.
- **The shop keeps only a SHA-256 fingerprint** of the words. They are in no log and in no answer, except the one that makes them.
- **New words** at any time, in two steps: make a new account, then move everything to it. The old words work until the buyer has the new ones and says so, so a lost answer locks nobody out, and moving again is safe. Words that were replaced never open anything again, for nobody.
- **Mixed-up words are refused:** moving an account with nothing in it to one that has purchases changes nothing, because then the old and the new words were swapped.
- **New words do not change purchase codes.** A code that somebody already has keeps working until the purchase gets a new one, and the page says so.
- **A new code stops the old one,** for everybody and at once, also inside download links. The purchase then leaves every other account, because their lists would show the new code. The payment ID stays: whoever has it can still follow the order.
- **Only the account that a purchase was started in can replace its code.** At that moment nobody else had it. Otherwise somebody who copied a code could save the purchase in an account of their own, replace the code and lock the buyer out. A purchase that was saved in an account later keeps its code, and so does every purchase from before this rule. New words take this right along.
- **Repeating is safe:** the words and the old code give the code that works now, so a lost answer loses nothing.
- **A replaced code gets its own answer** in every tool. A download link keeps one answer for everything that is wrong.
- **When somebody saw the words too:** new words first, then new codes. Whoever has the words sees every new code.
- **Everything bought before joins.** Getting words and signing in put every purchase that this browser remembers in the account, not only the last one.
- **Buying never depends on it.** Without an account, or with words that stopped working, everything can be bought as before.
- **Lost words cannot be recovered.** Later, when the shop is online, email may do that: ask the owner first.

| Tool | Takes | Gives |
| --- | --- | --- |
| `create_account` | nothing | the eight words of a new, empty account |
| `save_purchase` | the words, a purchase code | the list, with this purchase in it |
| `get_purchases` | the words | the list |
| `replace_words` | the words, the words of a new account | the list, now in the new account |
| `replace_code` | the words, a purchase code | the new code of that purchase |
| `create_cart` | the words, if the buyer has them | a purchase that is in the account from the start |

The list has the newest purchase first: its code, what is in it, the total, when it was paid or that it is not, and whether it can get a new code. Purchases with nothing in them are left out. An agent makes an account only when the buyer asks for one, replaces words only after the buyer says that the new ones are saved, and replaces a code only when the buyer asks.

**Why this may be our own work:** it is the purchase code again, for more than one purchase. The shop makes one random secret of 88 bits; nobody chooses a password, and there is no personal data, reset or session to attack. As soon as buyers choose words, recover them by email or pay real money, use a proven provider.

**Known limit:** when somebody else signs in to Claude while the page is closed, this browser still has the words, as it has the purchase codes. Solve that before the page is shared with anyone.

## Service times
19. Monday to Friday, starting on the hour from 10:00 to 15:00, 60 minutes each, for 14 days including today. Show only free times that have not started. One buyer per time.
20. One shop time zone, `Europe/Madrid`, as a single setting.
21. The backend returns for each time, and every client shows the label unchanged:
    - start with offset: `2027-01-04T15:00:00+01:00`
    - zone name: `Europe/Madrid`
    - label: "Monday 4 January 2027, 15:00-16:00, Madrid time (UTC+1)"

## Notices
Before the cart, and again before payment: tax and delivery are included; orders cannot be cancelled; the products are examples, so no parcel or booking is real and only the files are; and the warning of a product, if it has one. As soon as there is a code, and again before payment: without an account, a lost code cannot be recovered.

## Order of work
E-book, then physical, then services with mixed carts, then the page. One tested commit and push each. After services, give a fresh agent only the tool descriptions and ask it to buy each type.

Then Bioscience: a page for each product, the category with its first two areas, services, search by words, and the other areas one by one.

## Page
Build `interface/` with a test-only local stand-in for the Claude link that passes calls to the real connector. Mark reading tools read-only. The page cannot fetch from 127.0.0.1.

## Needs the user
1. Add the shop as a local server in their Claude app: see "Add the shop to the Claude app" below.
2. Approve the page's access to the shop once it is published privately.
3. Decide whether to share it with anyone else. Hosting and a public address are out of scope for now.

## Add the shop to the Claude app
These steps are for the Claude desktop app on a Mac. They have not been tried in the Claude app itself yet: only the tests have started the shop in this way.

1. Find the two paths. In the Terminal, in the project folder:
   - `which node` gives the path of Node. `node --version` must say 22.18 or newer.
   - `pwd` gives the path of the project folder.
2. In the Claude app, open Settings > Developer > Edit Config. This shows the file `claude_desktop_config.json`. Add the shop, with your own two paths written in full (`~` does not work here). If the file already has `mcpServers`, add only the `online-shop` part inside it, and replace an older `online-shop`:

   ```json
   {
     "mcpServers": {
       "online-shop": {
         "command": "PATH_OF_NODE",
         "args": ["PATH_OF_PROJECT_FOLDER/backend/start-stdio.ts"]
       }
     }
   }
   ```

3. Start the database: `colima start`, then `npm run dev` in the project folder. Once it says that the shop is open, Ctrl+C may stop it: the database keeps running. Do this again after every restart of the Mac.
4. Quit the Claude app completely (Cmd+Q) and open it again. It now starts the shop itself.

Good to know:
- The order of steps 3 and 4 does not matter. Without the database every call fails, and once it runs they work, without a restart of the app.
- The Claude app and `npm run dev` can run at the same time. They share the same products, stock and orders.
- Orders in the Claude app show no download links, because only `npm run dev` can serve them. `get_file` gives the same files.
- After an update of the shop, quit the Claude app completely and open it again. Until then it runs the old shop, which does not know the new tools and areas. An old shop also gives the products of all areas in one very long answer.
- If it does not work, read `~/Library/Logs/Claude/mcp-server-online-shop.log`. If Node was updated or the project folder moved, the paths have changed: do steps 1, 2 and 4 again.
