---
name: crm
description: Read contacts and deals from the adopter's CRM over MCP.
format: dev.seedspec.connection/0.1
kind: mcp
server: server.json
transport: streamable-http
auth:
  suggested: oauth
  scopes: [crm.objects.deals.read]
uses: [events]
holds: [contacts, deals]
required: false
---
# CRM

Prefer search over listing. Without the connection, use `sample-deals`.
