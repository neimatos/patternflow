# API Contract

The contract is **not** hand-written in this kit. It's derived from the
live source. Owned by the project: fill in each section.

## Source of truth

| Source | URL / path | Use |
|--------|------------|-----|
| {API description, e.g. OpenAPI} | {url or path} | canonical endpoint contract |
| {machine-readable form} | {url or path} | programmatic read by the agent |
| Health | {url} | availability check |

{Whether the service is already running and who manages it. If it doesn't
respond, agents stop and notify the user.}

The routes and payloads are what the code and the live description say.
{Name any stale reference documents agents must never use as the
contract.}

## Conventions

{Route prefix, authentication and token refresh, CSRF, language
negotiation - one line each.}

### Response envelope

{The success and error shapes, with one example each, and where list
shapes are read from.}

## How the client side is generated

{How a client reads the contract for a task's resource and generates its
types and API functions - never inventing a field. Divergence between the
contract and what the feature needs: **stop and report**; don't work
around it on the client, don't invent an endpoint.}

## Scoping rules

{How account/organization scoping parameters are sent. Never accept a
scoping identifier coming from user input.}
