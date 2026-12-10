# AI slop version (not deployed)

This folder keeps the **unreviewed** first version, kept exactly as generated,
so we can compare it with the engineered system.

Prompt used (one short prompt, output accepted as is):

> make a beach resort cottage booking website with node express, booking form and dashboard

Run it locally only:

```
node ai-slop/server.cjs      # http://localhost:4000
npm run test:slop           # runs the same booking checks on both versions
```

Never deploy this folder.
