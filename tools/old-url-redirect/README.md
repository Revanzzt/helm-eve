# Forwarding page for the old address

After `Revanzzt/HeathensEvePrices` is renamed to `Revanzzt/helm-eve`, the old site address
https://revanzzt.github.io/HeathensEvePrices/ stops working, because GitHub does not forward GitHub Pages sites
after a rename. These files keep old bookmarks working.

1. Rename the main repo first.
2. Create a new public repo named `HeathensEvePrices` under Revanzzt.
3. Upload `index.html` from this folder, and upload it a second time as `404.html` so deep links forward too.
4. Settings → Pages → Deploy from a branch → `main`, folder `/ (root)`.

Visitors to the old address are sent to https://revanzzt.github.io/helm-eve/, keeping any `#item` or `#tab` part.
Their watchlist, alerts, settings and logins carry over, because both addresses are on the same site
(`revanzzt.github.io`) and the browser keeps that data per site, not per path.

Note: once a new repo uses the old name, GitHub stops forwarding `git` commands from the old name to `helm-eve`,
so update any local clones first: `git remote set-url origin https://github.com/Revanzzt/helm-eve.git`.
