# ShopFlowV1 (VSO-AI)

Chrome Extension (Manifest V3) that turns Shopee product links into AI-generated 20-second review videos using Google Flow.

Paste a Shopee product URL → extract product details and images → generate 10s + 10s video clips in Google Flow → merge into a single 20-second review video. Runs entirely inside the Chrome extension without requiring a local Node.js server.

## Getting Started

1. Open Chrome with a profile signed into Google Flow and navigate to `chrome://extensions`.
2. Enable **Developer mode**, click **Load unpacked**, and select the `extension/` directory.
3. Open the extension popup or side panel, paste a Shopee product link, and start generation.
