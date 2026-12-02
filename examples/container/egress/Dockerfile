# Egress proxy: the only way out of the run container. HTTPS and HTTP go
# through only to the hosts in allowed-hosts.txt; everything else gets 403.
FROM node:22-bookworm-slim
COPY proxy.mjs allowed-hosts.txt /egress/
USER node
EXPOSE 8888
CMD ["node", "/egress/proxy.mjs"]
