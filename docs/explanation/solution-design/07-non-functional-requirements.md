# 7. Non-functional requirements

How well the capabilities must work.

| | It must | Applies to |
|---|---|---|
| **N1** | Keep an operator's notes, paths and keys out of the repository. A test scans the docs, README and connector for keys, IDs and home paths | All |
| **N2** | Stop a capture or a web page from making an agent write outside its own notes, run commands or send data out. The Notion key goes only to Notion, sent by connector code | F1, F3 |
| **N3** | Take at most 10 captures in a run, and start none after 40 minutes | F1 |
| **N4** | Run on the Claude subscription, with web research off unless switched on | F1 to F7 |
| **N5** | Roll back a failed capture or note rebuild and carry on, and bring a broken scheduled job to the inbox within a day (proposed) | F1 to F7, F13 |
| **N6** | Take the next item by a fixed rule, and record each result in a ledger, failures too | F1, F13 |
