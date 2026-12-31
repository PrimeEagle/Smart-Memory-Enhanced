# Shared desktop and phone connections

No SillyTavern source changes or server plugins are required. Both devices must open the same authenticated HTTPS SillyTavern address. The browser still runs Memorize Chat; the server makes the model requests.

1. In Smart Memory Enhanced → Memory LLM, select OpenAI Compatible, set the URL to `http://127.0.0.1:1234/v1`, and enable **Via SillyTavern server (all devices)**. Leave the model unchanged. This uses SillyTavern's built-in chat-completion route with its normal CSRF protection. Streaming is requested when live progress listeners are active. Keep proxy buffering off on the SillyTavern route.
2. For embeddings, copy `sme-embeddings.conf` into the Nginx configuration directory. In the existing SillyTavern HTTPS server block (port 8087 in this setup), beside the existing portal authentication include, add `include sme-embeddings.conf;`. Do not add it to an unauthenticated listener. For Ollama instead, use `sme-ollama-embeddings.conf`. The fixed loopback upstream is selected by the administrator, not the browser. These examples assume locally accessible models without an API key.
3. Check the Nginx configuration with `nginx -t` before reloading it with `nginx -s reload`. In the extension, choose the matching embedding source and model, then enable **Via authenticated server route (all devices)**. The browser's embedding URL and API key aren't used in this mode.
4. Test embeddings and the extraction model from both devices. Check the browser's network panel: only same-origin requests to `/api/backends/chat-completions/generate` and `/sme-embeddings/v1/embeddings` should appear for LM Studio. A login page or a 404 indicates the portal route isn't ready. Do not disable authentication or CSRF checks.

The embedding include must be installed separately. Installing the extension alone does not change Nginx or SillyTavern. To revert, disable the two options, remove the include, test and reload Nginx.
