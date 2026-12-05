# Delivering a paid file to a Whop buyer

Whop's API has no product-level file attachment that an account (company) key can write. What it
does have is a **private experience**: `POST /experiences {app_id, company_id, name, is_public:false}`
with the Forums app (`app_dYfm2IdXhDMquv`). Every purchase makes the buyer a member of the company,
so a post in a private experience is visible to buyers and to nobody else.

Bidfold's private experience is **Purchases** — `exp_yFfuj5mvm1UMPQ`.

## The one thing that does not work

* A file uploaded with `visibility: private` comes back with a **pre-signed S3 URL that expires in
  24 hours**. A post cannot point at it: the buyer who arrives next week finds a dead link.
* `POST /forum_posts` with `attachments` returns *"Attachments are not supported for Account API
  keys"*.

So the files are uploaded `visibility: public` (a stable CDN URL) and the links live only inside the
private experience. That is obscurity, not authorisation: a buyer who forwards a link forwards the
file.

## What to do when gating must be real

Pick one, in order of cost:

1. **Dashboard attach (3 minutes per product).** Product → Files → upload the PDF/XLSX. Whop then
   serves it to buyers only and re-signs access per session. Delete the link from the Purchases post
   when you do, so there is one route to the file, not two.
2. **Gate at the edge (one Worker route).** A Worker on the venture's own domain that takes
   `?f=<file_id>`, reads the caller's Whop session, calls `GET /files/<id>` with the *caller's* token
   and 302s to the freshly signed URL. No stored links, no expiry problem, revocation is Whop's. This
   is the only option that stays automatic as products are added.
3. **Serve from the app.** The buyer is already inside the venture's Whop app; the app can fetch the
   signed URL at render time and never expose a durable link.

Until one of those exists, the private experience plus a public URL is what the estate has, and the
posts say so plainly rather than implying a gate that is not there.
