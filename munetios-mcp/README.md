# Munetios Mail and Drive MCP

Connect a remote MCP client to https://mcp.munetios.com/mcp using Streamable HTTP and OAuth. Sign in to Munetios and choose Mail, Drive, or both. Revoke access at https://mcp.munetios.com/connections.

The connector provides ChatGPT-compatible search and fetch tools. Mail fetches return readable message text. Drive fetches return text for supported formats or file metadata for other formats. Existing sharing permissions apply. Drive files protected by a lock are excluded, and the connector does not decrypt end-to-end encrypted content.

The Cloudflare Worker uses a dedicated OAuth KV namespace and private service bindings to the Accounts and Mail Workers. Deploy the named entrypoints in the Accounts and Mail Workers before deploying this Worker. From this directory, run npm ci and npm test to verify the OAuth flow locally, then wrangler deploy to publish the connector.
