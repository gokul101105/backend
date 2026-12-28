# Admin authentication

Install the backend dependencies with `npm ci`. Copy `.env.example` to `.env` and set `MONGODB_URI`. The server and owner commands also accept a local `src/.env` file. Values supplied by the process environment take precedence, followed by `.env` and then `src/.env`.

## Create the first owner

Supply `ADMIN_OWNER_EMAIL` and `ADMIN_OWNER_PASSWORD` to the command's environment and run `npm run auth:bootstrap-owner` from `backend`. The optional `ADMIN_OWNER_NAME` defaults to **Store owner**. Use a password from 15 to 128 characters. Supply bootstrap credentials through a trusted terminal or your hosting environment and clear the password variable afterward.

Run `npm run dev` in `backend` and `admin`. Open the admin at `http://localhost:5174` and sign in as the owner. Use **Users → Add user** to create **Admin** (full portal access including Users and Workspace Import) or **Staff** accounts. Give each new user the displayed temporary password privately; they will set a new password on first sign-in. Both the owner and admins can promote or demote non-owner roles, reset non-owner passwords, deactivate accounts, or delete non-owner accounts from **Users**. Only the owner can transfer ownership to an active admin who has finished setting their password.

For owner recovery, supply a new `ADMIN_OWNER_PASSWORD` and run `npm run auth:reset-owner-password`. This revokes the owner's previous sessions. Admin accounts and sessions are kept in MongoDB.

## Shared orders and inventory

Use a MongoDB replica set or Atlas cluster for the shared workspace. MongoDB transactions keep each order, its stock changes, its artwork references, and its inventory entries together.

1. Sign in as the owner on the browser with the catalogue, inventory, and order history you want to use.
2. From **Set up the shared workspace** on an affected page or in **Settings**, choose **Review data from this browser** or select an existing admin Export JSON file. Review the counts, then confirm the import once. Stock balances are copied directly from the source.
3. In **Orders → New order**, add regular or custom-print items, choose delivery or pickup, and enter the payment information agreed with the customer. For the same draft, save again if the network fails before a result appears.

The admin reads orders, stock, returns, designs, catalogue settings, and store settings from this shared workspace. Website checkout and browser demo features still use their existing storage. **Reset browser demo data** restores browser demo content, coupons, and custom requests. Back up private artwork by backing up the MongoDB database. Workspace JSON exports contain order details and artwork references.

## Hosting

For local development, use the `localhost` hostname consistently with backend port 4000, admin port 5174 or preview port 4174, and storefront port 5173. Set `VITE_API_URL` for each frontend when its API is hosted at a different origin.

In production, run with `NODE_ENV=production` and serve both the admin and API over HTTPS on the same domain or on sibling subdomains such as `admin.example.com` and `api.example.com`. Set `ADMIN_ORIGINS` to the exact admin origins, separated by commas without trailing slashes. Set `CORS_ORIGIN` to the storefront origins so public content remains available. If the API is behind a trusted proxy, set `TRUST_PROXY_HOPS` to the number of trusted hops and configure the proxy to overwrite forwarded headers. The default is 0.

## Tests

Run `npm test` from `backend`. Set `TEST_MONGODB_URI` for the auth integration tests and `TEST_WORKSPACE_MONGODB_URI` to a dedicated replica set for the shared order integration tests. Each suite creates and cleans up a uniquely named test database.
