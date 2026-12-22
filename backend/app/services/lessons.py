"""Curated macro / micro lessons: the Coach's "textbook".

Our data (knowledge.py) says WHAT happened and HOW OFTEN; these lessons say WHY it matters and
WHAT TO PRACTISE. They are written by hand, reviewed, and deliberately contain no numbers:
timers, win rates and gold values change every patch, so every number the Coach shows comes
from our data, never from this file (a test enforces it). Because they carry no numbers they
are also safe to hand to Gemini as context: `grounded()` has nothing to object to.

Where a lesson may be shown (Riot's third-party rules): champ select, loading screen, death
screen and post-game. Never as an in-game notification: these are conclusions and advice,
which Riot does not allow during live gameplay.

`categories` link a lesson to the mistake categories post-game finds
(deaths, objective, farming, vision, build), so a recurring mistake gets the lesson that fixes it.
`tags` link it to measured facts: early / late (scaling), hard_matchup / easy_matchup.
"""

from __future__ import annotations

from pydantic import BaseModel

PHASES = ("champ_select", "loading", "death", "postgame")
ROLES = ("TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY")
CATEGORIES = ("deaths", "objective", "farming", "vision", "build")

PRE = ("champ_select", "loading")
POST = ("death", "postgame")
ALL = PHASES
RIFT = "summoners_rift"
ARAMS = ("aram", "aram_mayhem")


class Lesson(BaseModel):
    id: str
    topic: str  # wave | trading | recall | vision | objectives | rotation | roam | teamfight | tracking | farming | build | matchup | mindset | map | tactics
    kind: str  # macro | micro
    title: str
    text: str
    roles: list[str] = []  # empty = every role
    categories: list[str] = []
    tags: list[str] = []
    phases: list[str] = list(ALL)
    modes: list[str] = [RIFT]  # services.game_modes ids the lesson is true in


def _l(id, topic, kind, title, text, roles=(), categories=(), tags=(), phases=ALL, modes=(RIFT,)) -> Lesson:
    return Lesson(id=id, topic=topic, kind=kind, title=title, text=text, roles=list(roles),
                  categories=list(categories), tags=list(tags), phases=list(phases), modes=list(modes))


LESSONS: list[Lesson] = [
    # ---- wave management --------------------------------------------------
    _l("wave-freeze", "wave", "micro", "Freeze kod svog tornja",
       "Kada je talas blizu tvog tornja, a ti si jači ili protivnik nema backup, zadrži talas tu: last-hituj i ne guraj. "
       "Protivnik mora da se izloži da bi farmao, a tvoj jungler ima kratak put do njega.",
       roles=("TOP", "MIDDLE", "BOTTOM"), categories=("farming", "deaths"), tags=("hard_matchup",)),
    _l("wave-slow-push", "wave", "micro", "Spori push prije objektiva ili backa",
       "Ubij samo caster miniona iz protivničkog talasa i pusti da tvoj talas raste. Veliki talas udara u toranj "
       "dok ti radiš nešto drugo: back, objektiv ili rotaciju, a protivnik bira između farme i tornja.",
       roles=("TOP", "MIDDLE", "BOTTOM"), categories=("farming", "objective")),
    _l("wave-crash-recall", "wave", "macro", "Prvo gurni talas, pa back",
       "Prije povratka u bazu brzo očisti talas u protivnički toranj. Tako gubiš najmanje miniona i iskustva, "
       "a protivnik ne može da te čeka sa freeze-om kad se vratiš.",
       categories=("farming", "deaths"), phases=ALL),
    _l("wave-dont-push-blind", "wave", "micro", "Ne guraj bez informacije",
       "Kad ne vidiš protivničkog junglera, a talas ti je kod njihovog tornja, ti si mamac. Guraj samo kad znaš "
       "gdje je jungler ili kad imaš ward na putu kojim bi došao.",
       roles=("TOP", "MIDDLE", "BOTTOM"), categories=("deaths", "vision")),
    _l("wave-side-lane", "wave", "macro", "Sporedna linija u kasnoj igri",
       "U kasnoj igri drži talase na sporednim linijama gurnute prema protivniku prije nego što tim krene na objektiv. "
       "Ne idi sam duboko na sporednu liniju kad je ključni objektiv uskoro: tim ostaje bez tebe.",
       categories=("objective", "deaths"), tags=("late",)),

    # ---- trading / laning micro ------------------------------------------
    _l("trade-cooldown", "trading", "micro", "Razmjena kad protivnik potroši sposobnost",
       "Najbolji trenutak za napad je kada protivnik iskoristi svoju glavnu sposobnost na minione ili promaši. "
       "Napadni, iskoristi svoju kombinaciju i povuci se prije nego što mu se sposobnost vrati.",
       roles=("TOP", "MIDDLE", "BOTTOM", "UTILITY"), tags=("easy_matchup",), phases=PRE),
    _l("trade-minion-aggro", "trading", "micro", "Pazi na agresiju miniona",
       "Kad napadneš protivničkog šampiona, njegovi minioni u blizini napadaju tebe. Razmjenjuj kada je talas mali "
       "ili kada je njegov talas već na tvojoj strani, inače gubiš razmjenu i kad pogodiš sve.",
       roles=("TOP", "MIDDLE", "BOTTOM", "UTILITY"), categories=("deaths",), phases=PRE),
    _l("trade-level-spike", "trading", "micro", "Prednost nivoa",
       "Ko prvi dobije novi nivo, posebno nivo sa ultimate sposobnošću, kratko je jači. Prati ko je bliže novom nivou "
       "i napadni tada, ili se povuci kad protivnik dobija nivo prije tebe.",
       roles=("TOP", "MIDDLE", "BOTTOM", "UTILITY"), tags=("early", "easy_matchup"), phases=PRE),
    _l("trade-hard-matchup", "trading", "micro", "Težak meč: igraj za farmu, ne za kill",
       "U teškom meču cilj je izaći iz lane faze bez velikog zaostatka. Farmaj ispod tornja, ne ulazi u razmjene "
       "koje protivnik bira i traži pomoć junglera tek kad protivnik pretjera.",
       categories=("deaths", "farming"), tags=("hard_matchup",), phases=PRE),
    _l("trade-easy-matchup", "trading", "micro", "Lak meč: pretvori prednost u nešto trajno",
       "Prednost u lane-u vrijedi samo kad je pretvoriš u toranj, objektiv ili prednost u zlatu. Kad protivnik ode "
       "u bazu, gurni talas i pomozi timu, umjesto da čekaš sam na liniji.",
       tags=("easy_matchup",), categories=("objective",), phases=PRE),

    # ---- recall / tempo --------------------------------------------------
    _l("recall-timing", "recall", "macro", "Back u pravom trenutku",
       "Idi u bazu kad imaš zlata za komponentu koja ti mijenja razmjenu, kad ti je talas gurnut i kad je malo zdravlja. "
       "Loš back je onaj zbog kog propustiš objektiv ili veliki talas.",
       categories=("farming", "objective", "build")),
    _l("recall-before-objective", "recall", "macro", "Back prije objektiva, ne tokom",
       "Kad se objektiv bliži, idi u bazu ranije da bi se vratio pun i sa kupljenim stvarima. Ko ide u bazu dok "
       "objektiv počinje, ostavlja tim u manjini.",
       categories=("objective", "deaths")),
    _l("recall-low-hp", "recall", "micro", "Malo zdravlja, mnogo rizika",
       "Sa malo zdravlja ostajanje radi još jednog talasa najčešće se završava smrću i većim gubitkom nego što taj "
       "talas vrijedi. Back je skoro uvijek jeftiniji od smrti.",
       categories=("deaths",), phases=POST),

    # ---- vision ----------------------------------------------------------
    _l("vision-control-ward", "vision", "macro", "Control Ward na svakom povratku",
       "Kupi Control Ward kad god ideš u bazu i postavi ga na ulaz u river ili u jungle pored objektiva. "
       "Jedan ward koji dugo živi vrijedi više od mnogo wardova koje odmah ubiju.",
       categories=("vision",)),
    _l("vision-before-objective", "vision", "macro", "Vision prije objektiva",
       "Postavi wardove oko objektiva i očisti protivničke prije nego što objektiv postane aktivan. Tim koji vidi "
       "ulaze bira borbu, a tim koji ne vidi ulazi naslijepo.",
       categories=("vision", "objective")),
    _l("vision-sweeper", "vision", "macro", "Čišćenje wardova",
       "Kad tvoj tim planira objektiv ili napad iz jungle-a, uzmi Oracle Lens i očisti protivničke wardove na putu. "
       "Bez njihovih wardova protivnik ne zna gdje ste.",
       roles=("JUNGLE", "UTILITY"), categories=("vision", "objective")),
    _l("vision-lane-ward", "vision", "micro", "Ward na liniji štiti od ganka",
       "Postavi ward na put kojim protivnički jungler dolazi do tvoje linije, posebno kad guraš. Ward ne služi da "
       "bude negdje, nego da te upozori na pravog čovjeka u pravo vrijeme.",
       roles=("TOP", "MIDDLE", "BOTTOM", "UTILITY"), categories=("vision", "deaths")),
    _l("vision-deep-support", "vision", "macro", "Support: dublji vision kad je bot linija sigurna",
       "Kad je bot talas gurnut i bezbjedan, support može da postavi ward dublje u protivnički jungle. Taj ward "
       "otkriva junglera i daje cijelom timu informaciju.",
       roles=("UTILITY",), categories=("vision",)),

    # ---- objectives ------------------------------------------------------
    _l("obj-priority", "objectives", "macro", "Prioritet linija prije objektiva",
       "Objektiv uzima tim čije linije su gurnute: oni stižu prvi, a protivnici moraju da biraju između farme i borbe. "
       "Prije objektiva gurni svoj talas.",
       categories=("objective",)),
    _l("obj-no-death-before", "objectives", "macro", "Ne umiri prije objektiva",
       "Smrt neposredno prije objektiva najčešće znači da ga protivnik uzima bez borbe. Kad je objektiv blizu, igraj "
       "sigurnije nego inače: tvoje prisustvo je vrijednije od jednog talasa.",
       categories=("objective", "deaths"), phases=ALL),
    _l("obj-trade", "objectives", "macro", "Razmjena objektiva",
       "Kad protivnik uzima objektiv koji ne možeš da braniš, uzmi nešto drugo na suprotnoj strani mape: toranj, "
       "drugi objektiv ili jungle kampove. Nemoj samo gledati kako ga uzimaju.",
       categories=("objective",)),
    _l("obj-smite", "objectives", "micro", "Smite borba za objektiv",
       "Jungler: prije objektiva drži Smite spreman i ne troši ga na kamp. Ako protivnički jungler ima Smite, pokušaj "
       "da ga primoraš da ga potroši ili da bude daleko od objektiva.",
       roles=("JUNGLE",), categories=("objective",)),

    # ---- jungle tracking (as a lesson, never as an in-game alert) -------------
    _l("track-start", "tracking", "macro", "Praćenje junglera: gdje je počeo",
       "Na početku meča gledaj koja linija kasni na leash i gdje se protivnički jungler pojavi prvi put. Iz toga "
       "se vidi s koje strane je počeo i kojom putanjom ide, pa znaš kada je tvoja linija u opasnosti.",
       tags=(), phases=PRE),
    _l("track-last-seen", "tracking", "macro", "Praćenje junglera: zadnje viđeno mjesto",
       "Kad vidiš protivničkog junglera na jednoj strani mape, druga strana je neko vrijeme sigurnija. Kad ga dugo "
       "nema na mapi, pretpostavi da dolazi prema tebi i igraj kao da je u blizini.",
       categories=("deaths",), phases=ALL),
    _l("track-counter-jungle", "tracking", "macro", "Jungler: igraj suprotno od protivnika",
       "Kad znaš gdje je protivnički jungler, idi na suprotnu stranu mape: uzmi njegove kampove, objektiv ili gank "
       "na drugoj liniji. Tako dobijaš nešto dok on dobija samo ono što je planirao.",
       roles=("JUNGLE",), categories=("objective",), phases=PRE + ("postgame",)),
    _l("track-timers", "tracking", "macro", "Pamti tajmere koje vidiš",
       "Kad vidiš da je objektiv uzet, zapamti vrijeme: tako znaš kada se vraća i možeš da se pripremiš ranije "
       "od protivnika.",
       categories=("objective",), phases=PRE),

    # ---- rotation / map --------------------------------------------------
    _l("rot-after-tower", "rotation", "macro", "Poslije prvog tornja",
       "Kad padne tvoj ili njihov prvi toranj, lane faza je praktično gotova. Grupiši se oko sljedećeg objektiva "
       "ili tornja umjesto da ostaneš na liniji gdje više nema šta da se uzme.",
       roles=("TOP", "MIDDLE", "BOTTOM", "UTILITY"), categories=("objective",)),
    _l("rot-mid-prio", "rotation", "macro", "Mid prio otvara mapu",
       "Mid koji prvi gurne talas može da ide u river i pomogne jungleru ili sporednoj liniji. Ko ima mid prio, bira "
       "gdje se igra.",
       roles=("MIDDLE", "JUNGLE"), categories=("objective",)),
    _l("rot-numbers", "rotation", "macro", "Brojčana prednost",
       "Kad protivnik ima manje ljudi na mapi (neko je mrtav ili u bazi), to je vrijeme za objektiv ili toranj. "
       "Kad je vaš tim u manjini, ne prihvataj borbu, čekaj.",
       categories=("deaths", "objective"), phases=ALL),

    # ---- teamfight -------------------------------------------------------
    _l("tf-position", "teamfight", "micro", "Pozicija u timskoj borbi",
       "Drži se na udaljenosti sa koje radiš štetu, a protivnički engage ne može da te dohvati. Prije borbe pogledaj "
       "ko od njih ima engage i stani iza svog tanka, a ne ispred.",
       roles=("MIDDLE", "BOTTOM"), categories=("deaths",), tags=("late",)),
    _l("tf-first-target", "teamfight", "micro", "Koga napasti",
       "Napadni najbližu metu koju možeš sigurno da dohvatiš, ne onu najvredniju iza tri protivnika. Šteta koju "
       "radiš živ vrijedi više od pokušaja da stigneš do njihovog carry-ja.",
       categories=("deaths",), tags=("late",)),
    _l("tf-engage-wait", "teamfight", "micro", "Ne ulazi prvi bez tima",
       "Ako si engage šampion, pogledaj gdje je tvoj tim prije nego što uđeš. Engage bez praćenja je samo smrt.",
       roles=("TOP", "JUNGLE", "UTILITY"), categories=("deaths",)),

    # ---- farming ---------------------------------------------------------
    _l("farm-lasthit", "farming", "micro", "Last-hit pod tornjem",
       "Pod tornjem: melee minionu treba dva udarca tornja pa tvoj, caster minionu tvoj udarac pa udarac tornja pa "
       "tvoj. Vježbaj u Practice Tool-u dok ne postane automatski.",
       roles=("TOP", "MIDDLE", "BOTTOM"), categories=("farming",)),
    _l("farm-jungle-camps", "farming", "macro", "Jungler: farma između akcija",
       "Kad nema ganka ni objektiva, čisti svoje kampove. Jungler koji samo traži gank zaostaje u nivou i zlatu, a "
       "kampovi su sigurno zlato koje niko ne može da ti uzme.",
       roles=("JUNGLE",), categories=("farming",)),
    _l("farm-late-waves", "farming", "macro", "Talasi u kasnijoj igri",
       "Poslije lane faze uzmi talas koji ti je na putu ka timu. Svaki talas koji pustiš da propadne je zlato "
       "koje fali za sljedeći item.",
       roles=("TOP", "MIDDLE", "BOTTOM", "JUNGLE"), categories=("farming",), tags=("late",)),

    # ---- build -----------------------------------------------------------
    _l("build-adapt", "build", "macro", "Build prema protivniku",
       "Pogledaj od koga dolazi šteta: protiv mnogo fizičke štete armor, protiv magije magic resist, protiv mnogo "
       "liječenja anti-heal. Isti build u svakom meču gubi protiv timova koji ga kažnjavaju.",
       categories=("build",)),
    _l("build-components", "build", "macro", "Komponente prije punog itema",
       "Kad nemaš zlata za cijeli item, kupi komponentu koja ti odmah daje snagu u razmjeni. Back sa zlatom koje "
       "ne potrošiš je izgubljeno vrijeme.",
       categories=("build", "farming")),

    # ---- mindset / champion plan -----------------------------------------
    _l("plan-early", "mindset", "macro", "Tvoj šampion je jak rano",
       "Tvoj šampion pobjeđuje u kraćim partijama: igraj aktivno u prvim minutima, pomozi jungleru oko prvih "
       "objektiva i pokušaj da završiš meč prije nego što protivnik dobije svoje iteme.",
       tags=("early",), phases=PRE),
    _l("plan-late", "mindset", "macro", "Tvoj šampion je jak kasnije",
       "Tvoj šampion pobjeđuje u dužim partijama: ne moraš da dobiješ lane, moraš da ga preživiš. Farmaj, izbjegavaj "
       "rizične borbe rano i čekaj da ti itemi rade posao.",
       tags=("late",), categories=("deaths",), phases=PRE),
    _l("mind-one-goal", "mindset", "macro", "Jedan cilj po meču",
       "Izaberi jednu stvar koju popravljaš ovaj meč, na primjer manje smrti prije objektiva ili Control Ward na "
       "svakom backu. Mali napredak u jednoj stvari traje duže od pokušaja da popraviš sve odjednom.",
       phases=PRE + ("postgame",)),
    # ---- roaming ---------------------------------------------------------
    _l("roam-when", "roam", "macro", "Kada ići u roam",
       "Roam ima smisla kada je tvoj talas gurnut u protivnički toranj, protivnik na liniji je u bazi ili ne može da "
       "te prati, a na liniji gdje ideš postoji šansa za kill, toranj ili objektiv. Bez gurnutog talasa roam ti "
       "uzima minione i iskustvo, i to je često skuplje od onoga što dobiješ.",
       roles=("MIDDLE", "TOP", "UTILITY", "JUNGLE"), categories=("objective", "farming"), phases=ALL),
    _l("roam-how", "roam", "macro", "Kako ići u roam",
       "Prvo gurni talas, pa idi kroz river ili kroz svoj jungle, a ne kroz sredinu linije gdje te protivnik vidi. "
       "Javi timu pingom prije nego što stigneš i dođi iz pravca koji protivnik ne vidi, iza njegovog warda ili "
       "kroz bush. Ako te vide na putu, vrati se: talas je bitniji od roama koji ne uspije.",
       roles=("MIDDLE", "TOP", "UTILITY"), categories=("objective",), phases=PRE + ("postgame",)),
    _l("roam-answer", "roam", "macro", "Kad protivnik ode u roam",
       "Kad protivnik sa tvoje linije nestane, odmah pinguj timu i gurni talas u njegov toranj. Ako ne možeš da ga "
       "pratiš, uzmi minione i ploče tornja: on gubi talas, a ti dobijaš zlato bez rizika.",
       roles=("MIDDLE", "TOP", "BOTTOM", "UTILITY"), categories=("farming", "objective"), phases=PRE + ("postgame",)),
    _l("roam-support", "roam", "macro", "Support roam",
       "Support može da ode u mid ili u jungle kad je bot talas gurnut, a ADC može sam da farma bezbjedno ili ide u "
       "bazu. Usput postavi ward. Ne ostavljaj ADC-a samog na liniji kad protivnici imaju oba igrača tamo.",
       roles=("UTILITY",), categories=("vision", "objective"), phases=PRE + ("postgame",)),

    # ---- where to ward -----------------------------------------------------
    _l("ward-top", "vision", "micro", "Wardovi za top",
       "Na top liniji ward ide u river bush pored linije ili u tri-bush na protivničkoj strani kad guraš. Kad igraš "
       "ispod svog tornja, ward u river ulaz na tvojoj strani pokazuje junglera koji dolazi preko rivera.",
       roles=("TOP",), categories=("vision", "deaths"), phases=PRE + ("death", "postgame")),
    _l("ward-mid", "vision", "micro", "Wardovi za mid",
       "Mid ima dva ulaza iz rivera, gore i dole. Kad guraš, ward u river bush ili ulaz na strani gdje je protivnički "
       "jungler zadnji put viđen. Kad je talas kod tebe, ward na ulaz iz tvog jungle-a nije potreban, tvoj jungle te štiti.",
       roles=("MIDDLE",), categories=("vision", "deaths"), phases=PRE + ("death", "postgame")),
    _l("ward-bot", "vision", "micro", "Wardovi za bot",
       "Na bot liniji ključni su tri-bush i river bush prema dragonu. Kad guraš talas, ward u tri-bush ili river bush "
       "na strani odakle dolazi jungler; pixel bush u riveru pokazuje i jungle i dragon.",
       roles=("BOTTOM", "UTILITY"), categories=("vision", "deaths"), phases=PRE + ("death", "postgame")),
    _l("ward-jungle", "vision", "micro", "Wardovi za junglera",
       "Jungler postavlja ward na ulaz u protivnički jungle ili kod scuttle-a u riveru, da vidi gdje je protivnički "
       "jungler. Prije objektiva ward ide u bush pored objektiva, a Oracle Lens čisti njihove wardove.",
       roles=("JUNGLE",), categories=("vision", "objective"), phases=PRE + ("death", "postgame")),

    # ---- matchups by opponent type (vs_* tags come from Data Dragon classes) --
    _l("vs-assassin", "matchup", "micro", "Protiv asasina",
       "Asasin je najopasniji kad dobije ultimate i kad te uhvati samog. Stoj blizu svojih miniona i tornja, ward na "
       "boku, i ne idi sam kroz river bez vision-a. Ako si mag, Seeker's Armguard pa Zhonya's Hourglass ti spašava "
       "život; ostali biraju armor ili štit. Maksuj sposobnost koja ti brže čisti talas, da ne stojiš dugo izložen.",
       tags=("vs_assassin",), categories=("deaths",), phases=PRE + ("death",)),
    _l("vs-mage", "matchup", "micro", "Protiv poke maga",
       "Mag pobjeđuje dugim dometom i sposobnostima, pa stoj iza svojih miniona da mu blokiraju skillshot. Napadni "
       "kad promaši glavnu sposobnost, tada je bez odbrane. Rani magic resist (Null-Magic Mantle, Mercury's Treads) "
       "smanjuje poke, a Doran's Shield pomaže da izdržiš lane.",
       tags=("vs_mage",), categories=("deaths", "farming"), phases=PRE + ("death",)),
    _l("vs-ranged-top", "matchup", "micro", "Melee protiv ranged šampiona",
       "Ranged protivnik te bije bez rizika dok farmaš. Koristi bush da prekineš njegov domet, pusti da ti talas dođe "
       "pod toranj i čekaj ganka ili njegovu grešku. Doran's Shield i Second Wind pomažu da preživiš, a armor ili "
       "MR protiv njegove vrste štete smanjuje razmjene.",
       roles=("TOP", "MIDDLE"), tags=("vs_ranged",), categories=("farming", "deaths"), phases=PRE + ("death",)),
    _l("vs-tank", "matchup", "micro", "Protiv tanka",
       "Tank te rijetko ubija sam, ali skuplja zlato i kasnije štiti tim. Ne troši vrijeme na duge razmjene u kojima "
       "on ne gubi ništa: farmaj, guraj i koristi prednost za roam ili objektiv. Kupi item sa procentualnom štetom "
       "ili armor/magic penetration protiv njegovog oklopa.",
       tags=("vs_tank",), categories=("farming", "build"), phases=PRE + ("postgame",)),
    _l("vs-fighter", "matchup", "micro", "Protiv bruisera",
       "Bruiser je jak u dugim borbama i često se liječi. Razmjenjuj kratko: udari i povuci se prije nego što on "
       "uzvrati punom kombinacijom. Anti-heal item (Executioner's Calling, Bramble Vest, Oblivion Orb) smanjuje "
       "liječenje kad se borba ipak desi.",
       tags=("vs_fighter",), categories=("deaths", "build"), phases=PRE + ("death",)),
    _l("vs-marksman", "matchup", "micro", "Protiv ADC-a na liniji",
       "ADC je slab kad mu nema supporta i kad nema domet do tebe. Razmjene biraj kad protivnički support ode ili "
       "potroši ključnu sposobnost. Armor itemi i Plated Steelcaps smanjuju štetu od autoattack-a.",
       tags=("vs_marksman",), categories=("deaths",), phases=PRE + ("death",)),
    _l("vs-engage", "matchup", "micro", "Protiv engage supporta",
       "Engage support (hook, skok, stun) traži da stojiš na pogrešnom mjestu. Stoj iza svojih miniona kad je hook "
       "spreman i ne prilazi kad ga ne vidiš. Kad promaši engage, to je tvoj trenutak za razmjenu. Mercury's Treads "
       "ili Quicksilver Sash pomažu protiv kontrole.",
       roles=("BOTTOM", "UTILITY"), tags=("vs_engage",), categories=("deaths",), phases=PRE + ("death",)),
    _l("vs-enchanter", "matchup", "micro", "Protiv enchanter supporta",
       "Enchanter štiti i liječi svog ADC-a, pa duga razmjena ide njima u korist. Napadni kad potroši štit ili kad "
       "nije blizu svog ADC-a. Anti-heal i Serpent's Fang protiv štitova smanjuju njegov uticaj.",
       roles=("BOTTOM", "UTILITY"), tags=("vs_enchanter",), categories=("build",), phases=PRE + ("death",)),

    # ---- map control and tactics (topics map / tactics; wards by game state) ----------
    _l("map-river", "map", "macro", "Kontrola rijeke",
       "Rijeka je put kojim junglere i roameri dolaze do linija i objektiva. Tim koji drži vision u rijeci zna gdje "
       "je protivnik i može da reaguje prvi. Kad tvoja linija ima prioritet, iskoristi to da postaviš ward u rijeci.",
       categories=("vision", "objective")),
    _l("map-jungle-entrance", "map", "macro", "Ulazi u jungle prije objektiva",
       "Prije objektiva bitnije je držati ulaze u jungle sa svoje strane nego sam objektiv. Tim koji zatvori ulaze "
       "tjera protivnika da prolazi kroz mjesta koja ti vidiš.",
       categories=("objective", "vision")),
    _l("map-deny-vision", "map", "macro", "Uskrati protivniku vision",
       "Čišćenje protivničkih wardova vrijedi koliko i postavljanje svojih. Kad protivnik ne vidi, mora da igra "
       "oprezno ili da rizikuje. Sweeper i Control Ward čiste put prije nego što tim krene.",
       categories=("vision",)),
    _l("map-prio", "map", "macro", "Igraj oko linije koja ima prioritet",
       "Linija sa prioritetom je ona čiji talas je gurnut prema protivniku, pa njen igrač može da se pomjeri prvi. "
       "Jungler i support neka igraju na strani mape gdje tvoje linije mogu prve da dođu.",
       categories=("objective",), roles=("JUNGLE", "UTILITY", "MIDDLE")),
    _l("tactic-split", "tactics", "macro", "Split push",
       "Kad si jak sam na sporednoj liniji, guraj talas i tjeraj protivnika da pošalje jednog ili više igrača na tebe. "
       "Tvoj tim tada ne smije da ulazi u borbu: čeka, drži vision i uzima ono što protivnik ostavi.",
       roles=("TOP", "MIDDLE"), categories=("objective",), tags=("late",)),
    _l("tactic-131", "tactics", "macro", "Raspored jedan, tri, jedan",
       "Dva igrača drže sporedne linije, ostatak tima drži sredinu i ne prihvata borbu. Protivnik mora da bira koju "
       "liniju brani. Radi samo kad igrači na sporednim linijama mogu da pobjegnu ili da pobijede sami.",
       categories=("objective",), tags=("late",)),
    _l("tactic-siege", "tactics", "macro", "Opsada tornja",
       "Sa poke šampionima ili kad imaš prednost, ne ulazi ispod tornja: gurni talas, napadaj protivnike izdaleka i "
       "čekaj da se toranj sam otvori. Ako protivnik izađe da brani, borba je na tvojim uslovima.",
       categories=("objective", "deaths")),
    _l("tactic-pick", "tactics", "macro", "Pick prije objektiva",
       "Uhvatiti jednog protivnika samog na ivici mape otvara objektiv bez prave borbe. Postavi vision tamo gdje "
       "protivnik mora da prođe da bi farmao, i napadni kad je sam.",
       categories=("objective", "vision")),
    _l("tactic-behind", "tactics", "macro", "Igra iz zaostatka",
       "Kad tvoj tim zaostaje, ne traži velike borbe: farmaj na sigurnoj strani mape, postavljaj defanzivne wardove "
       "i čekaj grešku protivnika. Razmijeni objektiv koji ne možeš da braniš za nešto na drugoj strani.",
       categories=("deaths", "objective")),
    _l("tactic-ahead", "tactics", "macro", "Zatvori partiju kad vodiš",
       "Prednost se gubi kad tim čeka. Kad vodiš, gurni sporedne talase, postavi duboki vision i uzmi sledeći objektiv "
       "zajedno. Ne idi sam u protivnički jungle: jedna smrt vraća protivnika u igru.",
       categories=("objective", "deaths")),
    _l("tactic-cross-map", "tactics", "macro", "Razmjena na suprotnoj strani mape",
       "Ako protivnik uzima objektiv koji ne možeš da braniš, uzmi nešto na drugoj strani mape: toranj, jungle kampove "
       "ili drugi objektiv. Tim koji uzalud trči u izgubljenu borbu gubi oboje.",
       categories=("objective", "deaths")),
    _l("ward-ahead", "vision", "macro", "Wardovi kad vodiš",
       "Kad vodiš, postavljaj wardove duboko u protivnički jungle: vidiš gdje farmaju i možeš da ih uhvatiš. "
       "Idi da postaviš te wardove samo sa timom ili kad znaš gdje su protivnici.",
       categories=("vision",)),
    _l("ward-behind", "vision", "macro", "Wardovi kad gubiš",
       "Kad gubiš, postavljaj wardove u svoj jungle i na ulaze u njega. Cilj nije da vidiš protivnika daleko, već da "
       "ne budeš iznenađen dok farmaš i braniš.",
       categories=("vision", "deaths")),

    # ---- by division (tags div_low / div_mid / div_high / div_apex, services.divisions) ----
    _l("div-low-deaths", "mindset", "macro", "Iron do Silver: manje smrti dobija partije",
       "Na ovom nivou partije se najčešće gube zbog smrti koje nisu bile potrebne: jurenje za killom, ostajanje sa "
       "malo zdravlja, ulazak u protivnički jungle bez informacije. Prije svake borbe pitaj se da li vidiš "
       "protivnike koji mogu doći. Ako ne vidiš, igraj sigurnije.",
       categories=("deaths",), tags=("div_low",)),
    _l("div-low-farm", "farming", "micro", "Iron do Silver: farma prije svega",
       "Svaki minion je zlato koje ti niko ne može oduzeti. Vježbaj last-hit u Practice Tool-u i u partiji ostani na "
       "liniji dok talas ne očistiš, umjesto da lutaš bez cilja. Stalna farma ti daje prednost i kad izgubiš razmjenu.",
       roles=("TOP", "JUNGLE", "MIDDLE", "BOTTOM"), categories=("farming",), tags=("div_low",)),
    _l("div-low-one-thing", "mindset", "macro", "Jedna stvar po partiji",
       "Ne pokušavaj da popraviš sve odjednom. Izaberi jednu naviku za ovu partiju, na primjer pogled na mapu "
       "posle svakog last-hita, i drži se samo nje. Kad postane automatska, pređi na sledeću.",
       tags=("div_low",)),
    _l("div-mid-objectives", "objectives", "macro", "Gold do Emerald: pretvori prednost u objektiv",
       "Ovdje igrači dobijaju razmjene i killove, ali prednost često ostane neiskorišćena. Posle svake dobre borbe "
       "pitaj tim šta sledeće uzimate: toranj, zmaja ili jungle protivnika. Kill bez objektiva brzo se zaboravi.",
       categories=("objective",), tags=("div_mid",)),
    _l("div-mid-vision", "vision", "macro", "Gold do Emerald: vision vodi tim",
       "Tim koji ima vision oko sledećeg objektiva bira borbu. Kupuj Control Ward na svakom povratku i postavi ga "
       "tamo gdje će tim biti uskoro, ne tamo gdje je bio. Wardovi u bazi ne pomažu nikome.",
       categories=("vision",), tags=("div_mid",)),
    _l("div-mid-tempo", "recall", "macro", "Gold do Emerald: tempo povratka",
       "Mnoge borbe ovdje se izgube jer pola tima nije tu. Idi u bazu kad je talas gurnut i prije nego što objektiv "
       "postane aktivan, pa se vrati zajedno s timom.",
       categories=("objective", "deaths"), tags=("div_mid",)),
    _l("div-high-plan", "rotation", "macro", "Diamond i Master: plan prije borbe",
       "Na ovom nivou svi znaju mehaniku: razliku pravi plan. Prije svakog objektiva dogovori ko gura koji talas, ko "
       "postavlja vision i ko čeka na sporednoj liniji. Tim sa planom ulazi u borbu na svojim uslovima.",
       categories=("objective", "vision"), tags=("div_high", "div_apex")),
    _l("div-high-build", "build", "macro", "Diamond i Master: build prema partiji",
       "Isti build svake partije gubi protiv tima koji se prilagođava. Pogledaj ko kod protivnika nosi štetu i kakvu, "
       "pa kupi odbranu ili penetraciju kad ti stvarno treba, ne po navici.",
       categories=("build",), tags=("div_high", "div_apex")),
    _l("div-apex-details", "mindset", "macro", "Grandmaster i Challenger: sitne prednosti",
       "Ovdje se partije dobijaju sitnicama: jedan talas više prije objektiva, jedan ward koji je vidio rotaciju, "
       "jedna sposobnost sačuvana za pravi trenutak. Posle partije traži te trenutke, ne samo velike greške.",
       tags=("div_apex",)),

    # ---- ARAM (one lane, random champions, shopping only after a death) ----------------
    _l("aram-deaths", "teamfight", "macro", "Smrt u ARAM-u",
       "U ARAM-u kupuješ iteme tek kad pogineš, ali svaka smrt ostavlja tim s manje igrača u borbi. Ako nisi tank, "
       "ne ulazi prvi: čekaj da protivnik potroši glavne sposobnosti, pa tek onda kreni.",
       categories=("deaths",), modes=ARAMS),
    _l("aram-relic", "teamfight", "micro", "Health relic",
       "Paket zdravlja na mapi vraća zdravlje i manu i pojavljuje se ponovo tek nakon nekog vremena. Uzmi ga kad ti "
       "zaista treba, a prepusti ga saigraču kome treba više. Protivnički paket je često razlog za borbu.",
       categories=("deaths",), modes=ARAMS),
    _l("aram-build", "build", "micro", "Build prema protivničkom timu",
       "Timovi su nasumični, pa build prati protivnike: protiv puno liječenja anti-heal, protiv puno magijske štete "
       "magic resist, protiv puno autoattack-a armor. Prvi item biraj prema tome ima li tvoj tim dovoljno frontline-a.",
       categories=("build",), modes=ARAMS),
    _l("aram-poke-engage", "teamfight", "macro", "Poke ili engage",
       "Poke tim pobjeđuje prije borbe: troši protivnike iz daljine i ulazi tek kad su niski. Engage tim mora brzo "
       "zatvoriti razmak, prije nego što izgubi previše zdravlja na poke-u. Prepoznaj šta je tvoj tim i igraj na to.",
       categories=("deaths",), modes=ARAMS),

    # ---- Arena (2v2 rounds, augments) -------------------------------------------------
    _l("arena-build", "build", "micro", "Augmenti i itemi u Areni",
       "Između rundi biraš augmente i iteme. Prati koji par te pobjeđuje i kupi odbranu protiv njihove vrste štete, "
       "a augmente biraj da se slažu s tvojim šampionom i s partnerom.",
       categories=("build",), modes=("arena",)),
    _l("arena-focus", "teamfight", "micro", "Fokus u Areni",
       "Runda se dobija kad oba igrača napadaju istu metu. Dogovori se s partnerom ko je meta i čuvaj kontrolu za "
       "trenutak kad protivnik pokuša da pobjegne ili da se izliječi.",
       modes=("arena",)),
]

BY_ID = {lesson.id: lesson for lesson in LESSONS}


def pick(*, role: str | None = None, categories: list[str] | tuple = (), tags: list[str] | tuple = (),
         phase: str | None = None, topic: str | None = None, limit: int = 3, mode: str = RIFT) -> list[Lesson]:
    """The lessons that fit best: mistake category first, then measured tags, then role-specific ones.

    Deterministic (same input = same lessons) so the Coach doesn't jump around between screens.
    """
    cats, tgs = list(dict.fromkeys(categories)), set(tags)

    def score(lesson: Lesson) -> tuple:
        cat_rank = min((cats.index(c) for c in lesson.categories if c in cats), default=None)
        return (
            0 if cat_rank is None else 10 - cat_rank,
            len(tgs & set(lesson.tags)),
            1 if role and role in lesson.roles else 0,
        )

    out = []
    for lesson in LESSONS:
        if mode not in lesson.modes:
            continue
        if phase and phase not in lesson.phases:
            continue
        if role and lesson.roles and role not in lesson.roles:
            continue
        if topic and lesson.topic != topic:
            continue
        out.append(lesson)
    if cats or tgs:
        out = [lesson for lesson in out if score(lesson)[:2] != (0, 0)] or out
    out.sort(key=score, reverse=True)  # stable: equal scores keep the textbook order
    return out[:limit]


def for_mistake(category: str, role: str | None = None, phase: str = "postgame", mode: str = RIFT) -> Lesson | None:
    found = pick(role=role, categories=[category], phase=phase, limit=1, mode=mode)
    return found[0] if found and category in found[0].categories else None


RANGED = 300  # attack range from which a champion counts as ranged (melee is 125-250)


def archetype_tags(opponent: str | None, *, tags: dict[str, list[str]], ranges: dict[str, int],
                   role: str | None = None, own: str | None = None) -> list[str]:
    """vs_* tags for the lane opponent from its Data Dragon classes (and attack range).

    The first Data Dragon tag is the champion's main class; supports are split into engage
    (tank class) and enchanter. Melee laners against a ranged one also get vs_ranged.
    """
    if not opponent or opponent not in tags or not tags[opponent]:
        return []
    cls = tags[opponent]
    main = cls[0]
    out = []
    if role == "UTILITY" or main == "Support":
        if main == "Support":
            out.append("vs_engage" if "Tank" in cls or "Fighter" in cls else "vs_enchanter")
        elif main == "Tank":
            out.append("vs_engage")
    mapped = {"Assassin": "vs_assassin", "Mage": "vs_mage", "Marksman": "vs_marksman", "Tank": "vs_tank",
              "Fighter": "vs_fighter"}.get(main)
    if mapped and mapped not in out and not (out and main == "Tank"):
        out.append(mapped)
    own_melee = own is None or own not in ranges or ranges[own] < RANGED
    if role in ("TOP", "MIDDLE") and own_melee and ranges.get(opponent, 0) >= RANGED and main != "Mage":
        out.append("vs_ranged")
    return out


def for_brief(*, role: str | None, categories: list[str], tags: list[str], phase: str = "loading",
              limit: int = 3, mode: str = RIFT) -> list[Lesson]:
    """Lessons for a champ select / loading brief: the lesson for this lane opponent's type first
    (if there is one), then the ones for the player's own recurring mistakes and measured tags."""
    out: list[Lesson] = []
    vs = [t for t in tags if t.startswith("vs_")]
    if vs:
        out += [les for les in pick(role=role, tags=vs, phase=phase, limit=1, mode=mode) if set(vs) & set(les.tags)]
    for les in pick(role=role, categories=categories, tags=[t for t in tags if not t.startswith("vs_")],
                    phase=phase, limit=limit + 1, mode=mode):
        if les not in out:
            out.append(les)
    return out[:limit]
