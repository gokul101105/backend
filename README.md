# Admin authentication

Install the backend dependencies with `npm ci`. Copy `.env.example` to `.env` and set `MONGODB_URI`. The server and owner commands also accept a local `src/.env` file. Values supplied by the process environment take precedence, followed by `.env` and then `src/.env`.

## Create the first owner

Supply `ADMIN_OWNER_EMAIL` and `ADMIN_OWNER_PASSWORD` to the command's environment and run `npm run auth:bootstrap-owner` from `backend`. The optional `ADMIN_OWNER_NAME` defaults to **Store owner**. Use a password from 15 to 128 characters. Supply bootstrap credentials through a trusted terminal or your hosting environment and clear the password variable afterward.

Run `npm run dev` in `backend` and `admin`. Open the admin at `http://localhost:5174` and sign in as the owner. Use **Users → Add staff user** to create staff accounts. Give each staff member the displayed temporary password privately. They will set a new password on first sign-in. The owner can reset a staff password or deactivate a staff account from the same screen.

For owner recovery, supply a new `ADMIN_OWNER_PASSWORD` and run `npm run auth:reset-owner-password`. This revokes the owner's previous sessions. Admin accounts and sessions are kept in MongoDB. The admin's **Reset demo data** action affects browser-local demo records.

## Hosting

For local development, use the `localhost` hostname consistently with backend port 4000, admin port 5174 or preview port 4174, and storefront port 5173. Set `VITE_API_URL` for each frontend when its API is hosted at a different origin.

In production, run with `NODE_ENV=production` and serve both the admin and API over HTTPS on the same domain or on sibling subdomains such as `admin.example.com` and `api.example.com`. Set `ADMIN_ORIGINS` to the exact admin origins, separated by commas without trailing slashes. Set `CORS_ORIGIN` to the storefront origins so public content remains available. If the API is behind a trusted proxy, set `TRUST_PROXY_HOPS` to the number of trusted hops and configure the proxy to overwrite forwarded headers. The default is 0.

## Tests

Run `npm test` from `backend`. Set `TEST_MONGODB_URI` to a dedicated test MongoDB instance to include the HTTP integration suite. The suite creates and cleans up a uniquely named test database.
