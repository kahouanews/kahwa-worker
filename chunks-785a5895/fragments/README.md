# Long-line fragments (Opus cannot fetch a line over ~12 KB)

Each fragment below is one consecutive byte range of a single source line. Join the fragments for a line IN ORDER with NO separator and you get the original line back byte-for-byte. Cuts are at entry boundaries (worker.js arrays: after `], `; goalbot-worker.js objects: after the comma in `","`), so no table entry is ever split across two fragments. Every fragment is <= 10,000 bytes.

Fetch via:

https://raw.githubusercontent.com/kahouanews/kahwa-worker/chunks-785a5895/chunks-785a5895/fragments/<filename>

## worker.js L318

| fragment | byte range | bytes |
|---|---|---|
| worker-L318-frag-01.txt | 0-9939 | 9939 |
| worker-L318-frag-02.txt | 9939-19912 | 9973 |
| worker-L318-frag-03.txt | 19912-29869 | 9957 |
| worker-L318-frag-04.txt | 29869-39840 | 9971 |
| worker-L318-frag-05.txt | 39840-49808 | 9968 |
| worker-L318-frag-06.txt | 49808-59799 | 9991 |
| worker-L318-frag-07.txt | 59799-68130 | 8331 |
| worker-L318-frag-08.txt | 68130-68150 | 20 |

## worker.js L319

| fragment | byte range | bytes |
|---|---|---|
| worker-L319-frag-01.txt | 0-9926 | 9926 |
| worker-L319-frag-02.txt | 9926-19880 | 9954 |
| worker-L319-frag-03.txt | 19880-29815 | 9935 |
| worker-L319-frag-04.txt | 29815-39812 | 9997 |
| worker-L319-frag-05.txt | 39812-49784 | 9972 |
| worker-L319-frag-06.txt | 49784-59772 | 9988 |
| worker-L319-frag-07.txt | 59772-63245 | 3473 |
| worker-L319-frag-08.txt | 63245-63263 | 18 |

## goalbot-worker.js L61

| fragment | byte range | bytes |
|---|---|---|
| goalbot-worker-L61-frag-01.txt | 0-9961 | 9961 |
| goalbot-worker-L61-frag-02.txt | 9961-19925 | 9964 |
| goalbot-worker-L61-frag-03.txt | 19925-29903 | 9978 |
| goalbot-worker-L61-frag-04.txt | 29903-39872 | 9969 |
| goalbot-worker-L61-frag-05.txt | 39872-42905 | 3033 |
| goalbot-worker-L61-frag-06.txt | 42905-42951 | 46 |

## goalbot-worker.js L2165

| fragment | byte range | bytes |
|---|---|---|
| goalbot-worker-L2165-frag-01.txt | 0-9977 | 9977 |
| goalbot-worker-L2165-frag-02.txt | 9977-12410 | 2433 |
| goalbot-worker-L2165-frag-03.txt | 12410-12472 | 62 |

