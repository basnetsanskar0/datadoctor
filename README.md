# DataDoctor

**Find problems, review the proposed corrections and replay a trusted recipe on the next file.**

This is an architecture starter with a small Python demonstration. It includes the full product plan for DataDoctor and its DataFlow visual editor. The web app, database, worker, hosted demo and ML features are planned. No credentials or third-party dependencies are required to explore the examples.

## Start here

1. Open a terminal in this directory. Use Python 3.10 or newer. On Windows, replace `python` with `py -3` if needed.
2. Run `python demo.py` to print a preview. It writes nothing.
3. Run `python demo.py orders --apply` to save a local CSV and report under `runs/orders/`. The original stays untouched. This flag is a local demonstration, not the planned server approval protocol.
4. Run `python demo.py orders_feb` to see the same recipe keep two conflicting orders.
5. Run `python demo.py orders_drift` to see a deliberate nonzero exit because amount was renamed to total.

| File | Expected outcome |
| --- | --- |
| January | 8 rows become 7. The score moves from 90.4 to 97.1. The missing amount and impossible date are still flagged. |
| February | 6 rows become 5. A repeated key with different values stays for review. |
| March | No output. The expected columns changed. |

The Python script uses only the synthetic examples. Keep the CSV and JSON fixtures together. The report includes cell values and hashes to help explain the calculations. Do not use this toy script to process confidential or untrusted data.

## Build the product

Read the [architecture guide](docs/ARCHITECTURE.md) for the user flow, technical design, repository layout, API, storage, scoring, release plan and example calculations. Paste the [implementation brief](BUILD_PROMPT.md) into a coding assistant with this repository open, or implement the milestones manually.

Start with the reusable engine, then implement the API, worker and browser review. Add the visual pipeline editor once a saved list of steps can be replayed successfully. The first public release should run the synthetic example in an isolated session.
