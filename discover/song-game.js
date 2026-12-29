/* Discover original song-theme quiz. No lyrics, recordings or music playback. */
(() => {
  "use strict";
  const BANK = [
  {
    "genre": "90s Country",
    "title": "Friends in Low Places",
    "artist": "Garth Brooks",
    "year": 1990,
    "story": "A man crashes his former girlfriend's elegant social event, makes a toast, and decides he feels more comfortable among his unpretentious friends."
  },
  {
    "genre": "90s Country",
    "title": "The Thunder Rolls",
    "artist": "Garth Brooks",
    "year": 1990,
    "story": "During a storm, a woman waits anxiously for her husband, only to discover evidence that he has been unfaithful."
  },
  {
    "genre": "90s Country",
    "title": "The Dance",
    "artist": "Garth Brooks",
    "year": 1989,
    "story": "Looking back on a love that ended, someone decides that the happiness they shared was worth the later heartache."
  },
  {
    "genre": "90s Country",
    "title": "Papa Loved Mama",
    "artist": "Garth Brooks",
    "year": 1991,
    "story": "A trucker's marriage unravels after he discovers his wife's affair, leading to a tragic confrontation."
  },
  {
    "genre": "90s Country",
    "title": "Chattahoochee",
    "artist": "Alan Jackson",
    "year": 1992,
    "story": "A man remembers learning about life and love as a teenager during summer days along a Georgia river."
  },
  {
    "genre": "2000s Country",
    "title": "Remember When",
    "artist": "Alan Jackson",
    "year": 2003,
    "story": "A married couple reflects on decades of shared memories, raising children, growing older and staying together."
  },
  {
    "genre": "2000s Country",
    "title": "Drive (For Daddy Gene)",
    "artist": "Alan Jackson",
    "year": 2002,
    "story": "A father recalls learning to operate boats and vehicles with his dad, then passes those experiences to his daughters."
  },
  {
    "genre": "90s Country",
    "title": "Gone Country",
    "artist": "Alan Jackson",
    "year": 1994,
    "story": "Three people from very different walks of life decide that reinventing themselves as country performers could be their big break."
  },
  {
    "genre": "90s Country",
    "title": "Check Yes or No",
    "artist": "George Strait",
    "year": 1995,
    "story": "A childhood classroom crush blossoms into a lasting marriage, beginning with a note asking whether the other child likes them."
  },
  {
    "genre": "90s Country",
    "title": "Carrying Your Love With Me",
    "artist": "George Strait",
    "year": 1997,
    "story": "A traveling man faces miles of distance from his sweetheart but feels comforted by their bond wherever he goes."
  },
  {
    "genre": "90s Country",
    "title": "I Can Still Make Cheyenne",
    "artist": "George Strait",
    "year": 1996,
    "story": "A rodeo cowboy gets devastating news from his partner over the phone, then chooses to keep traveling to his next competition."
  },
  {
    "genre": "90s Country",
    "title": "Blue Clear Sky",
    "artist": "George Strait",
    "year": 1996,
    "story": "A man who has nearly given up on romance unexpectedly discovers a wonderful new love."
  },
  {
    "genre": "90s Country",
    "title": "Dust on the Bottle",
    "artist": "David Lee Murphy",
    "year": 1994,
    "story": "A young man visits an older friend for advice before a date and learns that some things improve with age."
  },
  {
    "genre": "90s Country",
    "title": "Watermelon Crawl",
    "artist": "Tracy Byrd",
    "year": 1994,
    "story": "A visitor at a small-town summer festival joins a lively celebration built around a fruit harvest and a dance."
  },
  {
    "genre": "90s Country",
    "title": "The Keeper of the Stars",
    "artist": "Tracy Byrd",
    "year": 1994,
    "story": "A man credits a higher power for bringing him together with the woman he loves."
  },
  {
    "genre": "90s Country",
    "title": "She's in Love with the Boy",
    "artist": "Trisha Yearwood",
    "year": 1991,
    "story": "A young couple faces a father's disapproval until the mother reminds him that their own romance began much the same way."
  },
  {
    "genre": "90s Country",
    "title": "XXX's and OOO's (An American Girl)",
    "artist": "Trisha Yearwood",
    "year": 1994,
    "story": "An ambitious young woman juggles modern responsibilities while trying to hold on to family traditions and independence."
  },
  {
    "genre": "90s Country",
    "title": "Independence Day",
    "artist": "Martina McBride",
    "year": 1993,
    "story": "A child recalls a holiday when her mother reached a desperate breaking point after years of domestic abuse."
  },
  {
    "genre": "90s Country",
    "title": "Wild Angels",
    "artist": "Martina McBride",
    "year": 1995,
    "story": "A couple marvels that their relationship has survived its mistakes and believes someone must be looking out for them."
  },
  {
    "genre": "90s Country",
    "title": "Bye Bye",
    "artist": "Jo Dee Messina",
    "year": 1998,
    "story": "Fed up with a partner who will not commit, a woman decides to stop waiting and leave the relationship behind."
  },
  {
    "genre": "90s Country",
    "title": "Heads Carolina, Tails California",
    "artist": "Jo Dee Messina",
    "year": 1996,
    "story": "Two people want a fresh start and are willing to let a coin toss decide which direction their road trip takes."
  },
  {
    "genre": "90s Country",
    "title": "I'm Alright",
    "artist": "Jo Dee Messina",
    "year": 1998,
    "story": "Two old acquaintances unexpectedly catch up, comparing their very different lives and remembering the dreams they once shared."
  },
  {
    "genre": "90s Country",
    "title": "Fancy",
    "artist": "Reba McEntire",
    "year": 1990,
    "story": "Looking back on poverty, a woman recalls her mother's desperate attempt to give her a chance at a different life."
  },
  {
    "genre": "90s Country",
    "title": "Is There Life Out There",
    "artist": "Reba McEntire",
    "year": 1991,
    "story": "A wife and mother loves her family but wonders what opportunities she might discover beyond her daily routine."
  },
  {
    "genre": "90s Country",
    "title": "Does He Love You",
    "artist": "Reba McEntire & Linda Davis",
    "year": 1993,
    "story": "Two women in love with the same man each wonder whether his affection for the other is stronger."
  },
  {
    "genre": "90s Country",
    "title": "Any Man of Mine",
    "artist": "Shania Twain",
    "year": 1995,
    "story": "A confident woman lays out her expectations for a partner who should appreciate her even on her less-than-perfect days."
  },
  {
    "genre": "90s Country",
    "title": "You're Still the One",
    "artist": "Shania Twain",
    "year": 1997,
    "story": "A couple celebrates a relationship that endured despite outsiders predicting they would never last."
  },
  {
    "genre": "90s Country",
    "title": "That Don't Impress Me Much",
    "artist": "Shania Twain",
    "year": 1997,
    "story": "Several men try to win someone over through intelligence, looks or possessions, but she wants something more meaningful."
  },
  {
    "genre": "90s Country",
    "title": "I Like It, I Love It",
    "artist": "Tim McGraw",
    "year": 1995,
    "story": "A man is so smitten with his new girlfriend that his usual interests and spending habits begin to change."
  },
  {
    "genre": "90s Country",
    "title": "Don't Take the Girl",
    "artist": "Tim McGraw",
    "year": 1994,
    "story": "A boy who initially resents bringing a girl along grows into a man desperate to protect that same woman."
  },
  {
    "genre": "90s Country",
    "title": "Something Like That",
    "artist": "Tim McGraw",
    "year": 1999,
    "story": "A man remembers a summer fair romance after unexpectedly meeting the girl from his past years later."
  },
  {
    "genre": "90s Country",
    "title": "It's Your Love",
    "artist": "Tim McGraw & Faith Hill",
    "year": 1997,
    "story": "A couple describes how their mutual affection has transformed their outlook and made ordinary life extraordinary."
  },
  {
    "genre": "90s Country",
    "title": "Amazed",
    "artist": "Lonestar",
    "year": 1999,
    "story": "A man is overwhelmed by the depth of his love and the closeness he feels every time he is with his partner."
  },
  {
    "genre": "2000s Country",
    "title": "What Hurts the Most",
    "artist": "Rascal Flatts",
    "year": 2006,
    "story": "After a painful separation, someone regrets all the important things they never got the chance to say."
  },
  {
    "genre": "2000s Country",
    "title": "Live Like You Were Dying",
    "artist": "Tim McGraw",
    "year": 2004,
    "story": "A serious health scare prompts a man to embrace adventures, reconcile relationships and reconsider what matters most."
  },
  {
    "genre": "2000s Country",
    "title": "Red Dirt Road",
    "artist": "Brooks & Dunn",
    "year": 2003,
    "story": "A man revisits the rural road where he experienced first love, youthful mistakes and lessons about faith and maturity."
  },
  {
    "genre": "90s Country",
    "title": "Where the Green Grass Grows",
    "artist": "Tim McGraw",
    "year": 1997,
    "story": "A city commuter dreams of leaving the traffic behind to build a peaceful family life out in the countryside."
  },
  {
    "genre": "2000s Country",
    "title": "Chicken Fried",
    "artist": "Zac Brown Band",
    "year": 2008,
    "story": "A musician celebrates simple pleasures, family, home and gratitude for those who protect his freedom."
  },
  {
    "genre": "2000s Country",
    "title": "Toes",
    "artist": "Zac Brown Band",
    "year": 2008,
    "story": "A traveler escapes everyday worries on a beach vacation, then returns home still longing for that carefree lifestyle."
  },
  {
    "genre": "2000s Country",
    "title": "Need You Now",
    "artist": "Lady A",
    "year": 2009,
    "story": "Two lonely people consider contacting each other late at night despite knowing it may reopen old wounds."
  },
  {
    "genre": "2000s Country",
    "title": "Before He Cheats",
    "artist": "Carrie Underwood",
    "year": 2005,
    "story": "A woman suspects her boyfriend is flirting with someone else at a bar, so she takes out her anger on his cherished truck."
  },
  {
    "genre": "2000s Country",
    "title": "Jesus, Take the Wheel",
    "artist": "Carrie Underwood",
    "year": 2005,
    "story": "A frightened mother loses control of her car on a winter road and reconsiders her faith after surviving."
  },
  {
    "genre": "2000s Country",
    "title": "American Honey",
    "artist": "Lady A",
    "year": 2010,
    "story": "An adult longs for the innocent, slower-paced summers and simple joys of growing up in a rural community."
  },
  {
    "genre": "2000s Country",
    "title": "Courtesy of the Red, White and Blue (The Angry American)",
    "artist": "Toby Keith",
    "year": 2002,
    "story": "A patriotic narrator expresses outrage after his country is attacked and determination to defend it."
  },
  {
    "genre": "2000s Country",
    "title": "As Good as I Once Was",
    "artist": "Toby Keith",
    "year": 2005,
    "story": "An aging man admits that his youthful endurance is gone, but insists he can still rise to an occasional challenge."
  },
  {
    "genre": "2000s Country",
    "title": "Beer for My Horses",
    "artist": "Toby Keith & Willie Nelson",
    "year": 2002,
    "story": "Two men imagine a frontier-style response to wrongdoing and celebrate the idea of bringing criminals to justice."
  },
  {
    "genre": "2000s Country",
    "title": "American Soldier",
    "artist": "Toby Keith",
    "year": 2003,
    "story": "A service member explains the sacrifices and responsibilities of military life while trying to support his family."
  },
  {
    "genre": "2000s Country",
    "title": "I'm Gonna Miss Her",
    "artist": "Brad Paisley",
    "year": 2001,
    "story": "A fisherman is forced to choose between his favorite hobby and his girlfriend, with an unexpectedly comic result."
  },
  {
    "genre": "2000s Country",
    "title": "Mud on the Tires",
    "artist": "Brad Paisley",
    "year": 2003,
    "story": "A man acquires a new truck and invites his sweetheart to take it out on an adventurous drive."
  },
  {
    "genre": "2000s Country",
    "title": "Alcohol",
    "artist": "Brad Paisley",
    "year": 2005,
    "story": "A familiar beverage is personified as the sometimes helpful, sometimes disastrous influence behind people's social adventures."
  },
  {
    "genre": "2000s Country",
    "title": "Bless the Broken Road",
    "artist": "Rascal Flatts",
    "year": 2004,
    "story": "Someone realizes that years of disappointment and failed relationships ultimately led to the right partner."
  },
  {
    "genre": "2000s Country",
    "title": "Don't Blink",
    "artist": "Kenny Chesney",
    "year": 2007,
    "story": "A young man learns from an elderly stranger that life passes too quickly to take family and everyday moments for granted."
  },
  {
    "genre": "2000s Country",
    "title": "There Goes My Life",
    "artist": "Kenny Chesney",
    "year": 2003,
    "story": "A teenager fears his future is over after learning he will become a father, then discovers his child has become his greatest joy."
  },
  {
    "genre": "2000s Country",
    "title": "The Good Stuff",
    "artist": "Kenny Chesney",
    "year": 2002,
    "story": "A man enters a bar after an argument with his wife and receives unexpected advice from a widowed bartender."
  },
  {
    "genre": "2000s Country",
    "title": "Some Beach",
    "artist": "Blake Shelton",
    "year": 2004,
    "story": "A man repeatedly experiences frustrating everyday situations and mentally escapes to a peaceful tropical hideaway."
  },
  {
    "genre": "2000s Country",
    "title": "Austin",
    "artist": "Blake Shelton",
    "year": 2001,
    "story": "After a breakup, a woman keeps calling a former partner and discovers through his answering machine that he still cares."
  },
  {
    "genre": "2000s Country",
    "title": "Redneck Woman",
    "artist": "Gretchen Wilson",
    "year": 2004,
    "story": "A woman proudly rejects fancy expectations and celebrates her own down-to-earth identity."
  },
  {
    "genre": "2000s Country",
    "title": "Save a Horse (Ride a Cowboy)",
    "artist": "Big & Rich",
    "year": 2004,
    "story": "A pair of flashy cowboys arrive in town and turn a night out into an exaggerated country party."
  },
  {
    "genre": "2000s Country",
    "title": "I Hope You Dance",
    "artist": "Lee Ann Womack",
    "year": 2000,
    "story": "A loved one offers advice about staying curious, taking chances and fully embracing life's opportunities."
  },
  {
    "genre": "2000s Country",
    "title": "My Front Porch Looking In",
    "artist": "Lonestar",
    "year": 2003,
    "story": "A man who has traveled and seen beautiful places realizes his favorite view is his family at home."
  },
  {
    "genre": "Alternative Rock",
    "title": "Photograph",
    "artist": "Nickelback",
    "year": 2005,
    "story": "An old picture sends a man back through memories of his hometown, adolescence, friendships and youthful trouble."
  },
  {
    "genre": "Alternative Rock",
    "title": "Far Away",
    "artist": "Nickelback",
    "year": 2005,
    "story": "Someone separated from a loved one regrets the distance and wants another chance to express their commitment."
  },
  {
    "genre": "Alternative Rock",
    "title": "How You Remind Me",
    "artist": "Nickelback",
    "year": 2001,
    "story": "A man reflects on his shortcomings and the resentment surrounding a troubled relationship."
  },
  {
    "genre": "Alternative Rock",
    "title": "Rockstar",
    "artist": "Nickelback",
    "year": 2005,
    "story": "An aspiring celebrity imagines an extravagant life of fame, money and excess, poking fun at the fantasy."
  },
  {
    "genre": "Alternative Rock",
    "title": "With Arms Wide Open",
    "artist": "Creed",
    "year": 1999,
    "story": "A man learns he will become a father and hopes to guide his child toward a hopeful future."
  },
  {
    "genre": "Alternative Rock",
    "title": "Higher",
    "artist": "Creed",
    "year": 1999,
    "story": "A narrator imagines escaping ordinary reality for an ideal world where people can find peace and unity."
  },
  {
    "genre": "Alternative Rock",
    "title": "My Sacrifice",
    "artist": "Creed",
    "year": 2001,
    "story": "Someone experiences a sense of freedom and renewal after reconnecting with an important part of their life."
  },
  {
    "genre": "Alternative Rock",
    "title": "Kryptonite",
    "artist": "3 Doors Down",
    "year": 2000,
    "story": "A person wonders whether a close companion will remain loyal when their strengths fail and they become vulnerable."
  },
  {
    "genre": "Alternative Rock",
    "title": "Here Without You",
    "artist": "3 Doors Down",
    "year": 2002,
    "story": "A traveling person misses a distant loved one and finds that memories keep their connection alive."
  },
  {
    "genre": "Alternative Rock",
    "title": "It's Not My Time",
    "artist": "3 Doors Down",
    "year": 2008,
    "story": "After reflecting on life's uncertainty, someone resolves to keep fighting rather than give up."
  },
  {
    "genre": "Alternative Rock",
    "title": "Broken",
    "artist": "Seether & Amy Lee",
    "year": 2004,
    "story": "Two people express loneliness and emotional vulnerability, finding comfort in each other."
  },
  {
    "genre": "Alternative Rock",
    "title": "The Reason",
    "artist": "Hoobastank",
    "year": 2003,
    "story": "Someone apologizes for past mistakes and credits a loved one with inspiring them to become a better person."
  },
  {
    "genre": "Alternative Rock",
    "title": "Bring Me to Life",
    "artist": "Evanescence",
    "year": 2003,
    "story": "A person feeling emotionally numb longs for someone to help them awaken and reconnect with life."
  },
  {
    "genre": "Alternative Rock",
    "title": "Boulevard of Broken Dreams",
    "artist": "Green Day",
    "year": 2004,
    "story": "A solitary traveler moves through an unfamiliar world, longing for someone to share their journey."
  },
  {
    "genre": "Alternative Rock",
    "title": "Wake Me Up When September Ends",
    "artist": "Green Day",
    "year": 2004,
    "story": "The passing of a particular month brings back painful memories of loss and the passage of time."
  },
  {
    "genre": "Pop Punk & Rock",
    "title": "Move Along",
    "artist": "The All-American Rejects",
    "year": 2005,
    "story": "Someone facing overwhelming personal struggles is encouraged to keep going even when they feel their hope and strength are exhausted."
  },
  {
    "genre": "Pop Punk & Rock",
    "title": "Gives You Hell",
    "artist": "The All-American Rejects",
    "year": 2008,
    "story": "After a breakup, someone imagines proving their former partner wrong by moving on successfully."
  },
  {
    "genre": "Pop Punk & Rock",
    "title": "Dirty Little Secret",
    "artist": "The All-American Rejects",
    "year": 2005,
    "story": "A narrator insists that a concealed romantic connection remain private, worried that revealing it could ruin everything."
  },
  {
    "genre": "Pop Punk & Rock",
    "title": "Swing, Swing",
    "artist": "The All-American Rejects",
    "year": 2002,
    "story": "After a breakup, a young man feels replaced and asks for support as he struggles to let go of his former girlfriend."
  },
  {
    "genre": "Pop Punk & Rock",
    "title": "All the Small Things",
    "artist": "blink-182",
    "year": 1999,
    "story": "A man appreciates the everyday gestures and affection of his partner, even amid the chaos of his life."
  },
  {
    "genre": "Pop Punk & Rock",
    "title": "What's My Age Again?",
    "artist": "blink-182",
    "year": 1999,
    "story": "A young adult behaves immaturely despite social pressure to grow up, creating awkward situations."
  },
  {
    "genre": "Pop Punk & Rock",
    "title": "1985",
    "artist": "Bowling for Soup",
    "year": 2004,
    "story": "A suburban mother reminisces about her teenage dreams, favorite bands and pop culture, feeling out of place in the present."
  },
  {
    "genre": "Pop Punk & Rock",
    "title": "Stacy's Mom",
    "artist": "Fountains of Wayne",
    "year": 2003,
    "story": "A teenage boy visits a female friend because he has developed a crush on her mother."
  },
  {
    "genre": "Pop Punk & Rock",
    "title": "Sk8er Boi",
    "artist": "Avril Lavigne",
    "year": 2002,
    "story": "A girl rejects a boy because he doesn't match her social circle, only to watch him become a successful musician."
  },
  {
    "genre": "Pop Punk & Rock",
    "title": "Complicated",
    "artist": "Avril Lavigne",
    "year": 2002,
    "story": "A girl is frustrated by someone who acts differently around other people rather than staying authentic."
  },
  {
    "genre": "90s Throwbacks",
    "title": "3AM",
    "artist": "Matchbox Twenty",
    "year": 1996,
    "story": "A worried person tries to navigate uncertainty and emotional strain late at night, shaped by experiences of illness in the family."
  },
  {
    "genre": "90s Throwbacks",
    "title": "Iris",
    "artist": "The Goo Goo Dolls",
    "year": 1998,
    "story": "Someone who feels misunderstood longs for a deep connection with a person who can truly see them."
  },
  {
    "genre": "90s Throwbacks",
    "title": "Slide",
    "artist": "The Goo Goo Dolls",
    "year": 1998,
    "story": "A young couple faces a difficult life-changing decision and wonders whether to leave their old lives behind."
  },
  {
    "genre": "90s Throwbacks",
    "title": "Only Wanna Be with You",
    "artist": "Hootie & The Blowfish",
    "year": 1994,
    "story": "A man describes the joys and everyday frustrations of being devoted to his partner."
  },
  {
    "genre": "90s Throwbacks",
    "title": "Hold My Hand",
    "artist": "Hootie & The Blowfish",
    "year": 1994,
    "story": "Someone offers companionship and encouragement to a person who is struggling."
  },
  {
    "genre": "90s Throwbacks",
    "title": "Semi-Charmed Life",
    "artist": "Third Eye Blind",
    "year": 1997,
    "story": "Beneath a cheerful sound, a narrator describes a destructive cycle of addiction and a desire to escape it."
  },
  {
    "genre": "90s Throwbacks",
    "title": "Closing Time",
    "artist": "Semisonic",
    "year": 1998,
    "story": "As a gathering ends, people are urged to leave and face whatever new beginning awaits them."
  },
  {
    "genre": "90s Throwbacks",
    "title": "One Week",
    "artist": "Barenaked Ladies",
    "year": 1998,
    "story": "A couple's argument unfolds through a rapid and humorous recounting of recent days and cultural references."
  },
  {
    "genre": "90s Throwbacks",
    "title": "Torn",
    "artist": "Natalie Imbruglia",
    "year": 1997,
    "story": "A woman discovers that the person she idealized is not who she thought, leaving her disillusioned and exposed."
  },
  {
    "genre": "90s Throwbacks",
    "title": "Save Tonight",
    "artist": "Eagle-Eye Cherry",
    "year": 1997,
    "story": "Two lovers try to make the most of their final evening together before a necessary departure."
  },
  {
    "genre": "80s Classics",
    "title": "Livin' on a Prayer",
    "artist": "Bon Jovi",
    "year": 1986,
    "story": "A working-class couple faces financial hardship, but their commitment to each other keeps them hopeful."
  },
  {
    "genre": "80s Classics",
    "title": "Don't Stop Believin'",
    "artist": "Journey",
    "year": 1981,
    "story": "Two young people leave familiar places in search of something more, crossing paths in a city full of dreamers."
  },
  {
    "genre": "80s Classics",
    "title": "Summer of '69",
    "artist": "Bryan Adams",
    "year": 1984,
    "story": "A man looks back on his youth, early attempts at making music, friendship and romance."
  },
  {
    "genre": "80s Classics",
    "title": "Every Rose Has Its Thorn",
    "artist": "Poison",
    "year": 1988,
    "story": "A musician reflects on a relationship ending and recognizes that even beautiful experiences can bring pain."
  },
  {
    "genre": "80s Classics",
    "title": "Jack & Diane",
    "artist": "John Cougar (John Mellencamp)",
    "year": 1982,
    "story": "Two small-town teenagers enjoy their young romance while realizing that adulthood will bring change."
  },
  {
    "genre": "One-Hit & Throwback Favorites",
    "title": "Come On Eileen",
    "artist": "Dexys Midnight Runners",
    "year": 1982,
    "story": "A young man urges his companion to break from convention and enjoy the freedom and excitement of youth."
  },
  {
    "genre": "One-Hit & Throwback Favorites",
    "title": "Tubthumping",
    "artist": "Chumbawamba",
    "year": 1997,
    "story": "A group celebrates the determination to recover after setbacks and keep going despite life's difficulties."
  },
  {
    "genre": "One-Hit & Throwback Favorites",
    "title": "Mambo No. 5 (A Little Bit of...)",
    "artist": "Lou Bega",
    "year": 1999,
    "story": "A flamboyant partygoer boasts about his numerous romantic interests and enthusiasm for dancing."
  },
  {
    "genre": "One-Hit & Throwback Favorites",
    "title": "Who Let the Dogs Out",
    "artist": "Baha Men",
    "year": 2000,
    "story": "A party becomes chaotic as the narrator complains about unruly men and challenges their behavior."
  },
  {
    "genre": "One-Hit & Throwback Favorites",
    "title": "Walking on Sunshine",
    "artist": "Katrina and the Waves",
    "year": 1985,
    "story": "Someone feels exuberant and newly confident because they believe their romantic feelings are returned."
  }
];
  const QUESTION_MS=45000, REVEAL_MS=5000, INACTIVE_MS=180000, RESULTS_MS=8000;
  const genres=[...new Set(BANK.map(q=>q.genre))];
  function shuffle(items){const a=[...items];for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}
  function create({onClose}){
    const el=document.createElement("section");
    el.id="songGame";el.hidden=true;el.setAttribute("role","dialog");el.setAttribute("aria-modal","true");el.setAttribute("aria-labelledby","songHeading");
    el.innerHTML=`<div class="song-card"><header class="song-header"><img src="/Official%20Logo.png?v=e903406" alt="Big Red Connect"><div><h1 id="songHeading">What's That Song?</h1><p>The Story Behind the Song</p></div><button type="button" id="songExit">✕ <span>Close</span></button></header><div id="songBody"></div></div>`;
    document.querySelector(".beta-shell").append(el);
    const css=document.createElement("style");css.textContent=`
      #songGame[hidden]{display:none!important}
      #songGame{position:absolute;inset:0;z-index:90;background:rgba(0,0,0,.65);display:grid;place-items:center;padding:clamp(8px,2vw,24px);color:#fff;overflow:auto;overscroll-behavior:contain}
      #songGame .song-card{width:min(840px,100%);max-height:100%;overflow:auto;background:#151515;border:1px solid #414141;border-radius:22px;padding:clamp(12px,2.7vw,26px);box-shadow:0 20px 64px #000a}
      #songGame .song-header{display:flex;align-items:center;gap:12px;border-bottom:1px solid #444;padding-bottom:12px;margin-bottom:14px}
      #songGame .song-header img{width:clamp(40px,7vw,70px);height:clamp(40px,7vw,70px);object-fit:contain}
      #songGame h1{font-size:clamp(23px,3.6vw,38px);margin:0;line-height:1.13}
      #songGame .song-header p{margin:3px 0 0;color:#c7c7c7;font-size:clamp(12px,1.9vw,16px)}
      #songGame button,#songGame select{font:inherit;color:#fff;border:1px solid #555;border-radius:12px;background:#272727;padding:12px;cursor:pointer;min-height:48px;font-weight:700}
      #songGame button:focus-visible,#songGame select:focus-visible{outline:3px solid #fff;outline-offset:2px}
      #songExit{margin-left:auto;flex-shrink:0}
      #songGame .song-meta{display:flex;justify-content:space-between;gap:8px;align-items:center;font-size:clamp(13px,2vw,17px);color:#ddd;font-weight:700}
      #songGame .song-track{height:8px;background:#3b3b3b;border-radius:8px;overflow:hidden;margin:8px 0 14px}
      #songGame .song-track span{display:block;height:100%;width:100%;background:#eee;transform-origin:left}
      #songGame .song-track span.urgent{background:#ff444b}
      #songGame .song-story{font-size:clamp(19px,3vw,30px);font-weight:730;line-height:1.24;text-align:center;margin:12px 0 18px}
      #songGame .song-options{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
      #songGame .song-options button{text-align:left;font-size:clamp(15px,2.4vw,22px);min-height:60px;display:flex;gap:10px;align-items:center;line-height:1.18}
      #songGame .song-options .letter{font-size:.8em;flex:0 0 22px;color:#ccc}
      #songGame .song-options button.correct{background:#145b37;border-color:#72db9c}
      #songGame .song-options button.incorrect{background:#78272a;border-color:#ff8d92}
      #songGame .song-options button:disabled{cursor:default;opacity:1}
      #songGame .song-reveal{min-height:48px;margin-top:12px;text-align:center;font-size:clamp(15px,2.1vw,20px)}
      #songGame .song-reveal strong{display:block;font-size:clamp(18px,2.8vw,27px)}
      #songGame .song-select{display:grid;gap:10px}
      #songGame .song-select label{font-weight:700;color:#ddd}
      #songGame .song-select select{width:100%}
      #songGame .song-modes{display:grid;grid-template-columns:1fr 1fr;gap:10px}
      #songGame .song-modes button{background:#c51621;border-color:#e84149;font-size:clamp(17px,2.5vw,24px)}
      #songGame .song-modes small{display:block;margin-top:4px;font-size:14px;font-weight:400}
      #songGame .song-results{text-align:center;padding:18px}
      #songGame .song-results strong{display:block;font-size:clamp(44px,8vw,80px);color:#ff555a;margin:8px}
      @media(max-width:540px){#songGame .song-options{grid-template-columns:1fr}#songGame .song-options button{min-height:48px}#songExit span{display:none}}
      @media(orientation:landscape) and (max-height:520px){#songGame .song-header{padding-bottom:5px;margin-bottom:5px}#songGame .song-header img{width:40px;height:40px}#songGame .song-story{margin:7px 0 9px;font-size:clamp(16px,2.4vw,23px)}#songGame .song-options button{min-height:43px;padding:8px}#songGame .song-options{gap:6px}#songGame .song-reveal{margin-top:5px;min-height:35px}#songGame .song-track{margin:5px 0 7px}}
    `;document.head.append(css);
    const body=el.querySelector("#songBody"), exit=el.querySelector("#songExit");
    let deck=[],position=0,score=0,mode="",phase="closed",used=new Set(),timer=null,tick=null,deadline=0,lastAction=0,lastFocus=null;
    function active(){return phase!=="closed";}
    function clear(){clearTimeout(timer);clearInterval(tick);timer=tick=null;}
    function show(){if(!active()){lastFocus=document.activeElement;}el.hidden=false;lastAction=Date.now();exit.focus();}
    function close(){if(!active())return;clear();phase="closed";el.hidden=true;body.replaceChildren();if(lastFocus?.isConnected)lastFocus.focus();onClose?.();}
    function node(tag,text,cls){const n=document.createElement(tag);n.textContent=text;if(cls)n.className=cls;return n;}
    function button(text,fn){const n=node("button",text);n.type="button";n.addEventListener("click",fn);return n;}
    function chooseDeck(genre,count){let pool=BANK.filter(q=>!genre||q.genre===genre);let fresh=pool.filter(q=>!used.has(q.title));if(fresh.length<Math.min(count,pool.length)){for(const q of pool)used.delete(q.title);fresh=pool;}let result=shuffle(fresh).slice(0,count);for(const q of result)used.add(q.title);return result;}
    function menu(){
      clear();show();phase="menu";body.replaceChildren();
      const wrap=node("div","","song-select"), label=node("label","Pick a music category");label.htmlFor="songGenre";const sel=document.createElement("select");sel.id="songGenre";
      for(const [value,name] of [["","Mystery Mix"],...genres.map(g=>[g,g])]){let o=node("option",name);o.value=value;sel.append(o);}
      const modes=node("div","","song-modes");
      function modeButton(title,count){let btn=button(title,()=>start(sel.value,count,"manual"));btn.append(node("small",count+" questions · "+(QUESTION_MS/1000)+" sec each"));return btn;}
      modes.append(modeButton("Quick Play",5),modeButton("Road Trip Challenge",15));
      function syncModes(){const available=sel.value?BANK.filter(q=>q.genre===sel.value).length:BANK.length;modes.lastChild.disabled=available<15;modes.lastChild.style.opacity=available<15?".45":"1";modes.lastChild.title=available<15?"Choose Mystery Mix or a larger category":"";}
      sel.addEventListener("change",syncModes);syncModes();wrap.append(label,sel,modes,node("p","Choose the song that best matches the story. If time runs out, the answer is revealed automatically."));body.append(wrap);
      timer=setTimeout(close,INACTIVE_MS);
    }
    function start(genre,count,kind){
      clear();show();mode=kind;deck=chooseDeck(genre,count);position=score=0;render();
    }
    function render(){
      clear();if(mode==="manual"&&Date.now()-lastAction>=INACTIVE_MS){close();return;}
      phase="question";const q=deck[position];body.replaceChildren();
      const meta=node("div","","song-meta"), left=node("span",mode==="attract"?"MUSIC TRIVIA":`Question ${position+1} of ${deck.length} · Score ${score}`), cat=node("span",q.genre), countdown=node("span",QUESTION_MS/1000+"s");countdown.id="songCountdown";meta.append(left,cat,countdown);
      const track=node("div","","song-track"), fill=node("span","");track.append(fill);track.setAttribute("aria-hidden","true");
      const story=node("p",q.story,"song-story");
      const options=node("div","","song-options");let pool=BANK.filter(x=>x.genre===q.genre&&x.title!==q.title);let choices=shuffle([q,...shuffle(pool).slice(0,3)]);
      const feedback=node("div","","song-reveal");feedback.setAttribute("aria-live","polite");
      let buttons=choices.map((choice,i)=>{let n=button("",()=>reveal(choice));n.append(node("span",String.fromCharCode(65+i),"letter"),node("span",choice.title));options.append(n);return n;});
      body.append(meta,track,story,options,feedback);deadline=Date.now()+QUESTION_MS;
      function reveal(choice){
        if(phase!=="question")return;
        if(Date.now()>=deadline)choice=null;
        clear();phase="reveal";if(choice){lastAction=Date.now();if(choice===q)score++;}
        buttons.forEach((btn,i)=>{btn.disabled=true;if(choices[i]===q)btn.classList.add("correct");else if(choices[i]===choice)btn.classList.add("incorrect");});
        left.textContent=mode==="attract"?"MUSIC TRIVIA":`Question ${position+1} of ${deck.length} · Score ${score}`;
        countdown.textContent="";fill.style.transform="scaleX(0)";
        feedback.append(node("strong",(choice===q?"Correct!":choice?"Not quite.":"Time's up!")+" · "+q.title),node("span",q.artist+" · "+q.year));
        timer=setTimeout(()=>{if(mode==="attract"){close();return;}if(++position<deck.length)render();else results();},REVEAL_MS);
      }
      function update(){let remaining=Math.max(0,deadline-Date.now());countdown.textContent=Math.ceil(remaining/1000)+"s";fill.style.transform=`scaleX(${remaining/QUESTION_MS})`;fill.classList.toggle("urgent",remaining<=5000);if(!remaining)reveal(null);}
      tick=setInterval(update,100);timer=setTimeout(()=>reveal(null),QUESTION_MS);update();
    }
    function results(){
      clear();phase="results";body.replaceChildren();const result=node("div","","song-results");result.append(node("h2",score===deck.length?"Music Legend!":score>=Math.ceil(deck.length*.6)?"Road Trip Rockstar!":"Keep on Rockin'!"),node("strong",score+" / "+deck.length),button("Play again",menu),button("Back to Discover",close));body.append(result);timer=setTimeout(close,RESULTS_MS);
    }
    exit.addEventListener("click",close);
    el.addEventListener("keydown",e=>{if(e.key==="Escape"){e.preventDefault();close();}if(e.key==="Tab"){let items=[...el.querySelectorAll("button:not(:disabled),select")];if(!items.length)return;let i=items.indexOf(document.activeElement);if(e.shiftKey&&i<=0){e.preventDefault();items.at(-1).focus();}else if(!e.shiftKey&&i===items.length-1){e.preventDefault();items[0].focus();}}});
    document.addEventListener("visibilitychange",()=>{if(document.hidden)close();});
    return {active,menu,attract:()=>start("",1,"attract"),close};
  }
  window.DiscoverSongGame={create};
})();
