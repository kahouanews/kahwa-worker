# kahwa-worker @ main 785a5895 — split into link-readable parts (<=10 KB)

The full worker.js (882,171 bytes, 12,558 lines) is too big for one fetch. Each part below is <=10 KB and byte-identical to its line range (no headers added). Opus fetches truncate at ~11-12 KB, so 10 KB parts leave headroom — no line is lost.

Fetch any part via its raw URL:

https://raw.githubusercontent.com/kahouanews/kahwa-worker/chunks-785a5895/chunks-785a5895/<filename>

Files <=10 KB are NOT split — read them directly from main:

https://raw.githubusercontent.com/kahouanews/kahwa-worker/main/<path>

## ./worker.js

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| worker-785a5895-part-01-L0001-0165.js | 1-165 | 9934 | e12826203120cc7f |
| worker-785a5895-part-02-L0166-0317.js | 166-317 | 9150 | 655a944a724f4462 |
| worker-785a5895-part-03-L0318-0318.js | 318-318 | 68150 | 15a7c229582a77ba |
| worker-785a5895-part-04-L0319-0319.js | 319-319 | 63263 | 120e02228b43d98f |
| worker-785a5895-part-05-L0320-0518.js | 320-518 | 9917 | 22213fe4f7dfbbc1 |
| worker-785a5895-part-06-L0519-0742.js | 519-742 | 9976 | 96ffae867d31fafe |
| worker-785a5895-part-07-L0743-0945.js | 743-945 | 9952 | 1501291d0e004655 |
| worker-785a5895-part-08-L0946-1121.js | 946-1121 | 9995 | 3bc72cf33c1fe203 |
| worker-785a5895-part-09-L1122-1231.js | 1122-1231 | 9637 | 558967208e865393 |
| worker-785a5895-part-10-L1232-1316.js | 1232-1316 | 9981 | e5abe1f591865213 |
| worker-785a5895-part-11-L1317-1455.js | 1317-1455 | 9939 | dbf9ac00ac277308 |
| worker-785a5895-part-12-L1456-1597.js | 1456-1597 | 9971 | f9898caf04701b84 |
| worker-785a5895-part-13-L1598-1805.js | 1598-1805 | 9993 | 18fac0789649665a |
| worker-785a5895-part-14-L1806-2008.js | 1806-2008 | 9984 | e448add00479f496 |
| worker-785a5895-part-15-L2009-2209.js | 2009-2209 | 9973 | fce49da3abc8629a |
| worker-785a5895-part-16-L2210-2396.js | 2210-2396 | 9946 | f7e12445dd21020d |
| worker-785a5895-part-17-L2397-2557.js | 2397-2557 | 9973 | eccdfe07a990f74c |
| worker-785a5895-part-18-L2558-2678.js | 2558-2678 | 9960 | dd60b10d50772c03 |
| worker-785a5895-part-19-L2679-2847.js | 2679-2847 | 9938 | da7a6b0b90ff92e1 |
| worker-785a5895-part-20-L2848-3012.js | 2848-3012 | 9903 | aa192aae5a05c84a |
| worker-785a5895-part-21-L3013-3206.js | 3013-3206 | 9978 | c92f8895e15d9a00 |
| worker-785a5895-part-22-L3207-3367.js | 3207-3367 | 9972 | d9accabb7f4f0b3f |
| worker-785a5895-part-23-L3368-3570.js | 3368-3570 | 9977 | 3603ed003b93c87f |
| worker-785a5895-part-24-L3571-3773.js | 3571-3773 | 9990 | 549bfedffd8b86d2 |
| worker-785a5895-part-25-L3774-3922.js | 3774-3922 | 9969 | f964a02e22b65847 |
| worker-785a5895-part-26-L3923-4083.js | 3923-4083 | 9989 | 52ff7cdb51cac67d |
| worker-785a5895-part-27-L4084-4234.js | 4084-4234 | 9993 | 32fe9a81f8b5b689 |
| worker-785a5895-part-28-L4235-4402.js | 4235-4402 | 9991 | 98a90a8c5d93cc0f |
| worker-785a5895-part-29-L4403-4553.js | 4403-4553 | 9190 | 5dd62ae7d0d7505c |
| worker-785a5895-part-30-L4554-4689.js | 4554-4689 | 9994 | 167b0eff5bea93b5 |
| worker-785a5895-part-31-L4690-4865.js | 4690-4865 | 9984 | db72b7211769eeea |
| worker-785a5895-part-32-L4866-5010.js | 4866-5010 | 9999 | 8313786a4062960e |
| worker-785a5895-part-33-L5011-5185.js | 5011-5185 | 9978 | 38aa286d5be92844 |
| worker-785a5895-part-34-L5186-5339.js | 5186-5339 | 9935 | 7e654f581ec91de4 |
| worker-785a5895-part-35-L5340-5489.js | 5340-5489 | 9999 | f6ecea02da1ca018 |
| worker-785a5895-part-36-L5490-5663.js | 5490-5663 | 9935 | 8efd361be4a8ef55 |
| worker-785a5895-part-37-L5664-5828.js | 5664-5828 | 9971 | 2f0d49a5cd5f6214 |
| worker-785a5895-part-38-L5829-5981.js | 5829-5981 | 9997 | 29e5830ae9b8c6e6 |
| worker-785a5895-part-39-L5982-6140.js | 5982-6140 | 9963 | 3782a4ffe347758d |
| worker-785a5895-part-40-L6141-6338.js | 6141-6338 | 9952 | 9f4f737192d4b403 |
| worker-785a5895-part-41-L6339-6536.js | 6339-6536 | 9994 | 3fa818667da97730 |
| worker-785a5895-part-42-L6537-6730.js | 6537-6730 | 9954 | db16a84a64e904c9 |
| worker-785a5895-part-43-L6731-6926.js | 6731-6926 | 9979 | 689434beae96ffb1 |
| worker-785a5895-part-44-L6927-7111.js | 6927-7111 | 9994 | 54f2d0f47c91dc70 |
| worker-785a5895-part-45-L7112-7260.js | 7112-7260 | 9950 | 12289e428f08f2c4 |
| worker-785a5895-part-46-L7261-7398.js | 7261-7398 | 9978 | 404530d109e16054 |
| worker-785a5895-part-47-L7399-7582.js | 7399-7582 | 9963 | bb8187c5ed4919e8 |
| worker-785a5895-part-48-L7583-7770.js | 7583-7770 | 9985 | 6aeecd7d5db2048a |
| worker-785a5895-part-49-L7771-7939.js | 7771-7939 | 9969 | f38778480e19360c |
| worker-785a5895-part-50-L7940-8098.js | 7940-8098 | 9966 | 45d6cb93f7806e49 |
| worker-785a5895-part-51-L8099-8264.js | 8099-8264 | 9979 | b3f3f97a978fa2a7 |
| worker-785a5895-part-52-L8265-8433.js | 8265-8433 | 9966 | fb852a76989fd860 |
| worker-785a5895-part-53-L8434-8602.js | 8434-8602 | 9983 | 18dbe9c2c568b44f |
| worker-785a5895-part-54-L8603-8781.js | 8603-8781 | 9982 | ef61970600c32612 |
| worker-785a5895-part-55-L8782-8966.js | 8782-8966 | 9987 | f905eae1b7b3bf61 |
| worker-785a5895-part-56-L8967-9117.js | 8967-9117 | 9916 | 1549ac92ca9481b6 |
| worker-785a5895-part-57-L9118-9290.js | 9118-9290 | 9994 | 4a274128eb6a1aa2 |
| worker-785a5895-part-58-L9291-9416.js | 9291-9416 | 9961 | c1bd3ffc1eaf739c |
| worker-785a5895-part-59-L9417-9624.js | 9417-9624 | 9992 | c70737096c9def4a |
| worker-785a5895-part-60-L9625-9766.js | 9625-9766 | 9802 | 2358b1b0651c6886 |
| worker-785a5895-part-61-L9767-9878.js | 9767-9878 | 9833 | d07370921e862315 |
| worker-785a5895-part-62-L9879-10042.js | 9879-10042 | 9943 | 0927b1becf147d3f |
| worker-785a5895-part-63-L10043-10237.js | 10043-10237 | 9967 | 2c3251f4a004e046 |
| worker-785a5895-part-64-L10238-10409.js | 10238-10409 | 9990 | 3ccfb3c22e90f93c |
| worker-785a5895-part-65-L10410-10566.js | 10410-10566 | 9999 | 9faf9a2c7633cdad |
| worker-785a5895-part-66-L10567-10740.js | 10567-10740 | 9914 | f26f0291d62f072f |
| worker-785a5895-part-67-L10741-10920.js | 10741-10920 | 9920 | 7b9d73e1e9db6763 |
| worker-785a5895-part-68-L10921-11094.js | 10921-11094 | 9951 | 596891f54a7a131b |
| worker-785a5895-part-69-L11095-11232.js | 11095-11232 | 9928 | 2726bdd2225bb757 |
| worker-785a5895-part-70-L11233-11376.js | 11233-11376 | 9913 | c058be07baeefdcd |
| worker-785a5895-part-71-L11377-11573.js | 11377-11573 | 9954 | 0e36d7e15eba1612 |
| worker-785a5895-part-72-L11574-11724.js | 11574-11724 | 9986 | a0f5cede724f7c6e |
| worker-785a5895-part-73-L11725-11892.js | 11725-11892 | 9965 | 8471c8517e688dc0 |
| worker-785a5895-part-74-L11893-12055.js | 11893-12055 | 9942 | 132074eaf8f3aafb |
| worker-785a5895-part-75-L12056-12224.js | 12056-12224 | 9927 | a8b7b3d9b08f5c0c |
| worker-785a5895-part-76-L12225-12383.js | 12225-12383 | 9996 | 296dc14c5d216873 |
| worker-785a5895-part-77-L12384-12511.js | 12384-12511 | 9862 | 8cb3fd7b9f68b949 |
| worker-785a5895-part-78-L12512-12559.js | 12512-12559 | 5519 | b6d6b341e4361a4b |

## ./goalbot-worker.js

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| goalbot-worker-785a5895-part-01-L0001-0057.js | 1-57 | 8569 | dac3a81a30645748 |
| goalbot-worker-785a5895-part-02-L0058-0060.js | 58-60 | 1810 | b5e960da4afb3bfb |
| goalbot-worker-785a5895-part-03-L0061-0061.js | 61-61 | 42951 | 9350a4b017b76f74 |
| goalbot-worker-785a5895-part-04-L0062-0062.js | 62-62 | 9938 | 62210a1e3b8a0958 |
| goalbot-worker-785a5895-part-05-L0063-0160.js | 63-160 | 9823 | a414bc2756352385 |
| goalbot-worker-785a5895-part-06-L0161-0267.js | 161-267 | 9920 | adc8ea91d6a278d0 |
| goalbot-worker-785a5895-part-07-L0268-0367.js | 268-367 | 9931 | bd953790cbd8bef8 |
| goalbot-worker-785a5895-part-08-L0368-0474.js | 368-474 | 9980 | c00144a72a7053bb |
| goalbot-worker-785a5895-part-09-L0475-0553.js | 475-553 | 9802 | c86ee93988ffa101 |
| goalbot-worker-785a5895-part-10-L0554-0672.js | 554-672 | 9893 | 8f140f2e827f6241 |
| goalbot-worker-785a5895-part-11-L0673-0788.js | 673-788 | 9992 | 4bbcf1b5dd580b08 |
| goalbot-worker-785a5895-part-12-L0789-0890.js | 789-890 | 9871 | 1df800f2117e3c02 |
| goalbot-worker-785a5895-part-13-L0891-1000.js | 891-1000 | 9813 | 064706f5a8afdc6d |
| goalbot-worker-785a5895-part-14-L1001-1105.js | 1001-1105 | 9864 | 41c3a13ca216ac44 |
| goalbot-worker-785a5895-part-15-L1106-1232.js | 1106-1232 | 9986 | 73ba142e579f1601 |
| goalbot-worker-785a5895-part-16-L1233-1347.js | 1233-1347 | 9804 | 8e303b166b3f796a |
| goalbot-worker-785a5895-part-17-L1348-1472.js | 1348-1472 | 9910 | a371954ac508441e |
| goalbot-worker-785a5895-part-18-L1473-1576.js | 1473-1576 | 9881 | 32a11cbc27c173cf |
| goalbot-worker-785a5895-part-19-L1577-1705.js | 1577-1705 | 9865 | adcedea06fd1654f |
| goalbot-worker-785a5895-part-20-L1706-1812.js | 1706-1812 | 9849 | 238eaebb73538a87 |
| goalbot-worker-785a5895-part-21-L1813-1923.js | 1813-1923 | 9890 | 8a1935ac6d2e6fa6 |
| goalbot-worker-785a5895-part-22-L1924-2044.js | 1924-2044 | 9991 | 7ef4b4e1300edbd7 |
| goalbot-worker-785a5895-part-23-L2045-2147.js | 2045-2147 | 9957 | 98d46bf7c0190612 |
| goalbot-worker-785a5895-part-24-L2148-2164.js | 2148-2164 | 2111 | 634a4b2ac4e004df |
| goalbot-worker-785a5895-part-25-L2165-2165.js | 2165-2165 | 12472 | ddd1fb3f2df961ee |
| goalbot-worker-785a5895-part-26-L2166-2288.js | 2166-2288 | 9988 | e9ab695733de530e |
| goalbot-worker-785a5895-part-27-L2289-2438.js | 2289-2438 | 9973 | f76f04a3d636d4f6 |
| goalbot-worker-785a5895-part-28-L2439-2564.js | 2439-2564 | 9934 | fb440efe4ff9e2c1 |
| goalbot-worker-785a5895-part-29-L2565-2671.js | 2565-2671 | 9916 | 346c06b73a228fd9 |
| goalbot-worker-785a5895-part-30-L2672-2756.js | 2672-2756 | 9948 | 1dbd8843714f3e25 |
| goalbot-worker-785a5895-part-31-L2757-2846.js | 2757-2846 | 9989 | 336915201b502c09 |
| goalbot-worker-785a5895-part-32-L2847-2953.js | 2847-2953 | 9952 | 8dd8d84d9515cd6c |
| goalbot-worker-785a5895-part-33-L2954-3076.js | 2954-3076 | 9998 | 5d416deade7b9e80 |
| goalbot-worker-785a5895-part-34-L3077-3156.js | 3077-3156 | 9954 | 10d1ca8eeee23743 |
| goalbot-worker-785a5895-part-35-L3157-3290.js | 3157-3290 | 9968 | a82b9a4ce2793421 |
| goalbot-worker-785a5895-part-36-L3291-3413.js | 3291-3413 | 9905 | 319802ca5803227f |
| goalbot-worker-785a5895-part-37-L3414-3525.js | 3414-3525 | 9938 | 44f9cafdf5abdb8e |
| goalbot-worker-785a5895-part-38-L3526-3622.js | 3526-3622 | 9930 | 3f0280bc9240c95d |
| goalbot-worker-785a5895-part-39-L3623-3684.js | 3623-3684 | 9658 | 9308ac94af8da9e4 |
| goalbot-worker-785a5895-part-40-L3685-3760.js | 3685-3760 | 9903 | 7d553fe413cb5b6d |
| goalbot-worker-785a5895-part-41-L3761-3879.js | 3761-3879 | 9890 | 33956465a5f4d3b3 |
| goalbot-worker-785a5895-part-42-L3880-3988.js | 3880-3988 | 9817 | f9d02498abbc53e0 |
| goalbot-worker-785a5895-part-43-L3989-4094.js | 3989-4094 | 9928 | 2135503ec6931ba8 |
| goalbot-worker-785a5895-part-44-L4095-4194.js | 4095-4194 | 9885 | e2c60981346c78d8 |
| goalbot-worker-785a5895-part-45-L4195-4311.js | 4195-4311 | 9889 | 64e5caebcdffce27 |
| goalbot-worker-785a5895-part-46-L4312-4398.js | 4312-4398 | 9935 | 8b1e069060627dcf |
| goalbot-worker-785a5895-part-47-L4399-4458.js | 4399-4458 | 9975 | 04fb9ff7988fd6b4 |
| goalbot-worker-785a5895-part-48-L4459-4519.js | 4459-4519 | 9955 | 42106a2474d004f3 |
| goalbot-worker-785a5895-part-49-L4520-4614.js | 4520-4614 | 9773 | c014079fd61cd50d |
| goalbot-worker-785a5895-part-50-L4615-4700.js | 4615-4700 | 9743 | 08e4ad0ef2bbda4e |

## ./kahwa-bulletin-gw.js

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| kahwa-bulletin-gw-785a5895-part-01-L0001-0123.js | 1-123 | 9861 | 491186bdaf9145ae |
| kahwa-bulletin-gw-785a5895-part-02-L0124-0247.js | 124-247 | 9983 | a61640653c228751 |
| kahwa-bulletin-gw-785a5895-part-03-L0248-0367.js | 248-367 | 9948 | 59aca85b2b3402ee |
| kahwa-bulletin-gw-785a5895-part-04-L0368-0472.js | 368-472 | 9863 | 450bf669b68e4fe5 |
| kahwa-bulletin-gw-785a5895-part-05-L0473-0556.js | 473-556 | 6851 | 9183ef10cc252f51 |

## ./kahwa-watchdog.js

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| kahwa-watchdog-785a5895-part-01-L0001-0113.js | 1-113 | 9952 | 194e6d419e9fe403 |
| kahwa-watchdog-785a5895-part-02-L0114-0207.js | 114-207 | 9981 | 7319cf8a1e50c510 |
| kahwa-watchdog-785a5895-part-03-L0208-0304.js | 208-304 | 9994 | 079e95b6c226e2de |
| kahwa-watchdog-785a5895-part-04-L0305-0418.js | 305-418 | 9941 | f3db94c22a3e91de |
| kahwa-watchdog-785a5895-part-05-L0419-0489.js | 419-489 | 6124 | 935682ca4813047f |

## ./test-audit-e5-e6-news-guards-2026-11-27.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-audit-e5-e6-news-guards-2026-11-27-785a5895-part-01-L0001-0117.mjs | 1-117 | 9998 | 1dd2420c3d92aaf9 |
| test-audit-e5-e6-news-guards-2026-11-27-785a5895-part-02-L0118-0213.mjs | 118-213 | 6729 | eabaf982ab269cbb |

## ./test-audit-f1-f2-f3-news-2026-11-28.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-audit-f1-f2-f3-news-2026-11-28-785a5895-part-01-L0001-0111.mjs | 1-111 | 9896 | 7d67d3be4c657d4d |
| test-audit-f1-f2-f3-news-2026-11-28-785a5895-part-02-L0112-0238.mjs | 112-238 | 9657 | 0553fa728d46884e |
| test-audit-f1-f2-f3-news-2026-11-28-785a5895-part-03-L0239-0363.mjs | 239-363 | 9946 | 472915dc2462168b |
| test-audit-f1-f2-f3-news-2026-11-28-785a5895-part-04-L0364-0400.mjs | 364-400 | 2400 | ef51c107ed1e70a3 |

## ./test-audit-f4-f8-news-2026-11-28.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-audit-f4-f8-news-2026-11-28-785a5895-part-01-L0001-0108.mjs | 1-108 | 9993 | 0011dad6c53ec8c8 |
| test-audit-f4-f8-news-2026-11-28-785a5895-part-02-L0109-0222.mjs | 109-222 | 9989 | 91262007f12e8474 |
| test-audit-f4-f8-news-2026-11-28-785a5895-part-03-L0223-0267.mjs | 223-267 | 3120 | 8cae11d7590a9936 |

## ./test-audit-f5-totw-2026-11-28.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-audit-f5-totw-2026-11-28-785a5895-part-01-L0001-0102.mjs | 1-102 | 9990 | 527d6328a3824bee |
| test-audit-f5-totw-2026-11-28-785a5895-part-02-L0103-0213.mjs | 103-213 | 9902 | f80ab6d4babe4b2b |
| test-audit-f5-totw-2026-11-28-785a5895-part-03-L0214-0223.mjs | 214-223 | 982 | 4b1c3525192602ba |

## ./test-audit-f6-f7-news-2026-11-28.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-audit-f6-f7-news-2026-11-28-785a5895-part-01-L0001-0097.mjs | 1-97 | 9838 | ffcdde97afd32526 |
| test-audit-f6-f7-news-2026-11-28-785a5895-part-02-L0098-0200.mjs | 98-200 | 9995 | 58a52b7515b6914e |
| test-audit-f6-f7-news-2026-11-28-785a5895-part-03-L0201-0212.mjs | 201-212 | 858 | cef6f0b8e65c29ba |

## ./test-breaking-fotmob-crosscheck-2026-11-24.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-breaking-fotmob-crosscheck-2026-11-24-785a5895-part-01-L0001-0166.mjs | 1-166 | 9983 | 74a29762e8e6fdcf |
| test-breaking-fotmob-crosscheck-2026-11-24-785a5895-part-02-L0167-0304.mjs | 167-304 | 9104 | e6b7fbc975be417a |

## ./test-fact-date-2026-11-29.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-fact-date-2026-11-29-785a5895-part-01-L0001-0124.mjs | 1-124 | 9864 | d9d6940ce977b8cf |
| test-fact-date-2026-11-29-785a5895-part-02-L0125-0239.mjs | 125-239 | 8993 | 446f7daf35ec02a0 |

## ./test-fwave-f7-f18-2026-11-27.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-fwave-f7-f18-2026-11-27-785a5895-part-01-L0001-0177.mjs | 1-177 | 9995 | a836948c33c91884 |
| test-fwave-f7-f18-2026-11-27-785a5895-part-02-L0178-0199.mjs | 178-199 | 1272 | 468981def97f6600 |

## ./test-lille-ahly-fix-2026-11-26.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-lille-ahly-fix-2026-11-26-785a5895-part-01-L0001-0137.mjs | 1-137 | 9855 | 6150fa27ef74d2dd |
| test-lille-ahly-fix-2026-11-26-785a5895-part-02-L0138-0202.mjs | 138-202 | 4878 | b92e891c56c658aa |

## ./test-live-score-gates-2026-11-25.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-live-score-gates-2026-11-25-785a5895-part-01-L0001-0125.mjs | 1-125 | 9833 | d194d2a63fcacdb3 |
| test-live-score-gates-2026-11-25-785a5895-part-02-L0126-0277.mjs | 126-277 | 9996 | 7af5ee964eae309f |
| test-live-score-gates-2026-11-25-785a5895-part-03-L0278-0298.mjs | 278-298 | 1285 | fa667711e4585c25 |

## ./test-mancity-gate-v2-2026-11-29.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-mancity-gate-v2-2026-11-29-785a5895-part-01-L0001-0155.mjs | 1-155 | 9927 | dd6f57bb32ff4805 |
| test-mancity-gate-v2-2026-11-29-785a5895-part-02-L0156-0331.mjs | 156-331 | 9250 | 50c43fc89a821524 |

## ./test-match-dup-2026-11-23.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-match-dup-2026-11-23-785a5895-part-01-L0001-0095.mjs | 1-95 | 9965 | cb133b59cc8b4ddd |
| test-match-dup-2026-11-23-785a5895-part-02-L0096-0126.mjs | 96-126 | 2538 | 5c3eda2ac01b089a |

## ./test-n1-rc-joint-2026-11-29.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-n1-rc-joint-2026-11-29-785a5895-part-01-L0001-0143.mjs | 1-143 | 9996 | d1c55406320ed5af |
| test-n1-rc-joint-2026-11-29-785a5895-part-02-L0144-0194.mjs | 144-194 | 3470 | 2cb9c64b7c632074 |

## ./test-news-freshness-radical-2026-11-26.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-news-freshness-radical-2026-11-26-785a5895-part-01-L0001-0158.mjs | 1-158 | 9833 | 5dcd101b131bf0d6 |
| test-news-freshness-radical-2026-11-26-785a5895-part-02-L0159-0287.mjs | 159-287 | 9993 | cbfd958533cddba4 |
| test-news-freshness-radical-2026-11-26-785a5895-part-03-L0288-0349.mjs | 288-349 | 4235 | 359f04fbfa4b6fb8 |

## ./test-result-claims-2026-11-29.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-result-claims-2026-11-29-785a5895-part-01-L0001-0135.mjs | 1-135 | 9931 | 1dfd1dca6449b036 |
| test-result-claims-2026-11-29-785a5895-part-02-L0136-0274.mjs | 136-274 | 9937 | 5b5769988a8f3564 |
| test-result-claims-2026-11-29-785a5895-part-03-L0275-0415.mjs | 275-415 | 9934 | c178a52209f9f3bb |
| test-result-claims-2026-11-29-785a5895-part-04-L0416-0448.mjs | 416-448 | 2327 | 2c16b76d590d94ac |

## ./test-slot-facts-2026-11-23.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-slot-facts-2026-11-23-785a5895-part-01-L0001-0112.mjs | 1-112 | 9994 | 57e011a534dab148 |
| test-slot-facts-2026-11-23-785a5895-part-02-L0113-0119.mjs | 113-119 | 598 | 1f88b04cbc3a25ce |

## ./test-story-dedupe-shared-2026-11-26.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-story-dedupe-shared-2026-11-26-785a5895-part-01-L0001-0145.mjs | 1-145 | 9963 | 5eff51f6bee7e987 |
| test-story-dedupe-shared-2026-11-26-785a5895-part-02-L0146-0286.mjs | 146-286 | 9997 | f67e1162d760f947 |
| test-story-dedupe-shared-2026-11-26-785a5895-part-03-L0287-0363.mjs | 287-363 | 5061 | 49a8bc18472a3c56 |

## ./test-worker-chat-fanar-badshape.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-worker-chat-fanar-badshape-785a5895-part-01-L0001-0203.mjs | 1-203 | 9884 | 1b7530315892b996 |
| test-worker-chat-fanar-badshape-785a5895-part-02-L0204-0238.mjs | 204-238 | 1896 | ad3fc5b3783d551e |

## ./test-worker-kv-reduction-2026-11-26.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-worker-kv-reduction-2026-11-26-785a5895-part-01-L0001-0154.mjs | 1-154 | 9996 | 60fbeba116d41e96 |
| test-worker-kv-reduction-2026-11-26-785a5895-part-02-L0155-0234.mjs | 155-234 | 4953 | 7972542c2cf82492 |

## ./test-writer-fix-2026-11-24.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-writer-fix-2026-11-24-785a5895-part-01-L0001-0124.mjs | 1-124 | 9938 | 731642ee9c50b81a |
| test-writer-fix-2026-11-24-785a5895-part-02-L0125-0136.mjs | 125-136 | 942 | 78a9760d0f7567cf |

## ./test-writer-fix-2026-11-25.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-writer-fix-2026-11-25-785a5895-part-01-L0001-0111.mjs | 1-111 | 9924 | d9b34155b484190f |
| test-writer-fix-2026-11-25-785a5895-part-02-L0112-0214.mjs | 112-214 | 9933 | b92dc23370c16a2b |
| test-writer-fix-2026-11-25-785a5895-part-03-L0215-0282.mjs | 215-282 | 6168 | 18bb57bf2a0e307f |

## ./test-writer-fix-2026-11-26.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-writer-fix-2026-11-26-785a5895-part-01-L0001-0160.mjs | 1-160 | 9938 | 1f7a8385158d8c5b |
| test-writer-fix-2026-11-26-785a5895-part-02-L0161-0276.mjs | 161-276 | 7624 | 9653deb45833d8ee |

## ./test-writer-temporal-fix-2026-11-25.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-writer-temporal-fix-2026-11-25-785a5895-part-01-L0001-0110.mjs | 1-110 | 9900 | 7653bd99cd881e98 |
| test-writer-temporal-fix-2026-11-25-785a5895-part-02-L0111-0206.mjs | 111-206 | 7872 | 7a66cff96a8b8755 |

## ./tests/test-espn-kickoff-detector.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-espn-kickoff-detector-785a5895-part-01-L0001-0212.mjs | 1-212 | 9954 | db7d31f76d4f1abb |
| test-espn-kickoff-detector-785a5895-part-02-L0213-0296.mjs | 213-296 | 4097 | 186c19572bcd06ad |

## ./tests/test-text-only.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-text-only-785a5895-part-01-L0001-0213.mjs | 1-213 | 9964 | 74de531ccd290c64 |
| test-text-only-785a5895-part-02-L0214-0278.mjs | 214-278 | 3877 | 95935b4fe28537a3 |

## ./tests/test-voho-photo.mjs

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| test-voho-photo-785a5895-part-01-L0001-0237.mjs | 1-237 | 9994 | d0bcb8f3f43215f9 |
| test-voho-photo-785a5895-part-02-L0238-0334.mjs | 238-334 | 4768 | af8eddc32bb571f0 |

## ./wrangler.toml

| part | lines | bytes | sha256-16 |
|---|---|---|---|
| wrangler-785a5895-part-01-L0001-0148.toml | 1-148 | 9989 | 946239ad2c84f50c |
| wrangler-785a5895-part-02-L0149-0299.toml | 149-299 | 9999 | 9db21f2d386a517c |
| wrangler-785a5895-part-03-L0300-0432.toml | 300-432 | 8984 | 7bf91ad416994c9a |


## Long-line fragments (read these instead of the part file for the 4 giant lines)

worker.js L318 (MATCH_TEAMS_EN, 68,150 B), L319 (MATCH_TEAMS_AR, 63,263 B),
goalbot-worker.js L61 (42,951 B) and L2165 (12,472 B) are each ONE line longer
than any fetch can read. They are split into <=10 KB fragments at entry
boundaries in chunks-785a5895/fragments/ — see fragments/README.md for the
list. Join a line's fragments IN ORDER with NO separator to rebuild the
original line byte-for-byte.

## Long-line fragments (read these instead of the part file for the 4 giant lines)

worker.js L318 (MATCH_TEAMS_EN, 68,150 B), L319 (MATCH_TEAMS_AR, 63,263 B),
goalbot-worker.js L61 (42,951 B) and L2165 (12,472 B) are each ONE line longer
than any fetch can read. They are split into <=10,000-byte fragments at entry
boundaries in chunks-785a5895/fragments/ — see fragments/README.md for the
list. Join a line's fragments IN ORDER with NO separator to rebuild the
original line byte-for-byte.
