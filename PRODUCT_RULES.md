# Product rules (answered by the first-principles review, 2026-12-22)

The user asked for open questions to be answered this way while they are away. These are the recommended choices.

## Code and cart
1. One random private code (at least 128 bits) opens one cart and its one order. Show it with "save this, it cannot be recovered".
2. Buyers set a quantity rather than add to it. Repeating a call changes nothing, and 0 removes the line.
3. Digital: quantity 0 or 1. Physical: a whole number up to current stock; above that, refuse and say how many are left. Service: one time per service; choosing another replaces it.
4. Never ask for or store a name, email, address or note.

## Catalog
A product can be no longer for sale. Then the shop does not show it, and nobody can put it in a cart. A cart or an order that already holds it goes on as before: its quantity or time can still be changed, and it can be paid and received.

The sample products are plain and fit any shop: an e-book, a notebook, a mug, a class and a consultation. The earlier ones, about mending, are no longer for sale.

## Checkout
5. An empty cart is refused. A physical line needs a valid pickup point (fixed list of three made-up ones). Without physical lines, none is asked for or stored.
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
16. Physical: `on_its_way` -> `ready_for_pickup` -> `collected`. `ready_at` is payment time plus 60 seconds, adjustable for tests, worked out on reading (no background job). Collecting early is refused and shows `ready_at`. Collecting twice returns the first `collected_at`. All physical lines travel as one parcel.
17. Service: the line is `booked` at payment and shows the time, the place and "show your code". It is `finished` once its hour is over.
18. Each order line shows its type, its status and the next action.

## Tracking
Every paid order has a payment ID, made when it is paid. It answers one question: how far is this order? It can be shared, because it can only look, and the buyer reads first what it shows. The purchase code stays the only key.

- **It looks like** `PAY-7K3M-9QTX-2BHD-W5RN`: 16 random characters, never I, L, O or U. Nobody can guess one. Only its letters and digits count, so capitals, spaces, dashes and anything pasted along, such as a full stop, do not matter. O counts as 0, and I and L count as 1.
- **It shows** when the order was paid, and per item the name, type, quantity and status, with the pickup point and the times of a parcel, and the time and place of a service.
- **It never shows or does** anything else: no purchase code, prices, files, download links, collecting or changing.
- **Buyers get it** with the paid order. Orders from before it existed have one too.
- **Every wrong value gets the same answer:** "No paid order has this payment ID. Check it and try again."
- An agent does the same with `track_order`.

## Service times
19. Monday to Friday, starting on the hour from 10:00 to 15:00, 60 minutes each, for 14 days including today. Show only free times that have not started. One buyer per time.
20. One shop time zone, `Europe/Madrid`, as a single setting.
21. The backend returns for each time, and every client shows the label unchanged:
    - start with offset: `2027-01-04T15:00:00+01:00`
    - zone name: `Europe/Madrid`
    - label: "Monday 4 January 2027, 15:00-16:00, Madrid time (UTC+1)"

## Notices
Before the cart, and again before payment: tax and delivery are included; orders cannot be cancelled. As soon as there is a code, and again before payment: a lost code cannot be recovered.

## Order of work
E-book, then physical, then services with mixed carts, then the page. One tested commit and push each. After services, give a fresh agent only the tool descriptions and ask it to buy each type.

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
- If it does not work, read `~/Library/Logs/Claude/mcp-server-online-shop.log`. If Node was updated or the project folder moved, the paths have changed: do steps 1, 2 and 4 again.
