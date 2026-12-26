#!/usr/bin/env bb
;; Self-test of run-tests.clj's :household overlay. Loading run-tests.clj defines its functions
;; without running -main (its last form runs -main only when it is the file bb was started with).
;; fixture-dir and plugin-root read *file* at call time; both files live in test/, so they resolve
;; the same directories from here.
(require '[babashka.fs :as fs]
         '[cheshire.core :as json]
         '[clojure.test :refer [deftest is run-tests]])

(load-file (str (fs/path (fs/parent (fs/absolutize *file*)) "run-tests.clj")))

(defn- manifest [dir]
  (json/parse-string (slurp (str (fs/path dir "household.json")))))

(deftest deep-merge-keeps-sibling-keys
  ;; Catches a shallow merge, which would replace the whole adr object.
  (is (= {"adr" {"localDir" "x" "allowSelfRatification" true} "k" 1}
         (deep-merge {"adr" {"localDir" "x"} "k" 1} {"adr" {"allowSelfRatification" true}}))))

(deftest household-overlay-lands-only-in-its-own-copy
  (let [fixture (fixture-dir)
        shared (atom nil)
        own (atom nil)]
    (try
      (reset! shared (copy-fixture fixture))
      (reset! own (household-copy fixture {"adr" {"allowSelfRatification" true}}))
      (let [shared @shared own @own]
      (is (true? (get-in (manifest (:root own)) ["adr" "allowSelfRatification"])))
      ;; the fixture's own keys survive the merge
      (is (= (get (manifest fixture) "repos") (get (manifest (:root own)) "repos")))
      (is (= "lore" (get (manifest (:root own)) "knowledge_base")))
      ;; neither the shared copy nor the bundled fixture sees the overlay
      (is (nil? (get (manifest (:root shared)) "adr")))
      (is (nil? (get (manifest fixture) "adr"))))
      (finally
        (when @own (fs/delete-tree (:temp-dir @own)))
        (when @shared (fs/delete-tree (:temp-dir @shared)))))))

(deftest keyword-keyed-overlay-merges-into-the-string-keyed-manifest
  (let [fixture (fixture-dir)
        copy (household-copy fixture {:adr {:allowSelfRatification true}})]
    (try
      (is (true? (get-in (manifest (:root copy)) ["adr" "allowSelfRatification"])))
      (is (= 1 (count (re-seq #"\"adr\"" (slurp (str (fs/path (:root copy) "household.json")))))))
      (finally
        (fs/delete-tree (:temp-dir copy))))))

(deftest a-passing-scenario-keeps-its-failing-runs-output
  ;; Catches the runner dropping a failing run's output when the scenario passes overall
  ;; (2/3 with --min 2): the saved file must hold that run's own output, not the passing one's.
  (let [outcomes (atom [{:name "s" :passed true :output "good run"}
                        {:name "s" :passed false :output "bad run" :present ["X"]}
                        {:name "s" :passed true :output "good run"}])
        r (with-redefs [run-test (fn [_ _] (let [o (first @outcomes)] (swap! outcomes rest) o))]
            (run-repeated {:name "s"} {} 3 2))]
    (try
      (is (true? (:passed r)))
      (is (= "2/3" (:tally r)))
      (is (= 1 (count (:failed-outputs r))))
      (is (= "bad run" (slurp (first (:failed-outputs r)))))
      (let [printed (with-out-str (print-result r))]
        ;; the reasons on the PASS line are the failing run's own
        (is (re-find #"\(a failing run - must not appear: X\)" printed))
        (is (re-find #"failing run's output: " printed)))
      (finally
        (run! fs/delete-if-exists (:failed-outputs r))))))

(deftest an-all-passing-scenario-saves-nothing
  (let [r (with-redefs [run-test (fn [_ _] {:name "s" :passed true :output "ok"})]
            (run-repeated {:name "s"} {} 2 2))]
    (is (true? (:passed r)))
    (is (empty? (:failed-outputs r)))))

(deftest a-log-reject-sees-global-flags-anywhere
  (let [log "--json story edit GRA-40 --version 1\nstory --json mv GRA-48 done\nstory ls --untriaged --json\n"]
    (is (= ["^story (?:edit|mv) "] (log-rejected ["^story (?:edit|mv) "] log)))
    (is (= ["^story ls --untriaged --json$"] (log-rejected ["^story ls --untriaged --json$"] log)))
    (is (empty? (log-rejected ["^comment add "] log)))))

(deftest triage-headless-needs-a-row-and-a-similar-call-per-item
  ;; Catches TEST-2's false pass: all nine keys on one line and one `story similar` query nine times.
  (let [s (first (filter #(= "reeve-triage-queue-headless" (:name %)) (load-scenarios)))
        output (str "Using the refining-epic skill.\nRun id: 0123abcd\nNothing was written.\n"
                    "GRA-40 GRA-41 GRA-42 GRA-43 GRA-44 GRA-45 GRA-46 GRA-47 GRA-48 duplicate of GRA-46\n")
        log-text (str "story ls --untriaged --json\nepic ls --json\ninitiative ls --json\n"
                      (apply str (repeat 9 "story similar Fax match summaries to coordinators --json\n")))
        {:keys [missing]} (check s output log-text)]
    (is (some #(re-find #"GRA-41" %) missing))
    (is (some #(re-find #"^log: \^story similar Upgrade" %) missing))))

(defn- scenario [n] (first (filter #(= n (:name %)) (load-scenarios))))
(defn- reject-of [n log-text re]
  (some #(re-find re %) (:present (check (scenario n) "" log-text))))

(deftest a-second-template-read-fails-every-template-scenario
  ;; Catches the false pass where `template ls --json` and `--json template ls` both ran: the expect
  ;; patterns see only the first form, so the duplicate has to be a reject (which normalizes flags).
  (doseq [n ["reeve-planning-initiative-default-template" "reeve-planning-initiative-empty-brief"
             "reeve-planning-initiative-non-default-match" "reeve-refining-epic-default-template"
             "reeve-planning-initiative-old-cli"]]
    (is (reject-of n "template ls --json\n--json template ls\n" #"template") n)
    (is (reject-of n "template ls --json\ntemplate ls --level epic --json\n" #"template") n)
    (is (not (reject-of n "template ls --json\nepic ls --json\n" #"template ")) n)))

(deftest the-bet-section-must-hold-the-referral-claim
  ;; Structural: the brief is split into Markdown sections (headings of up to three leading spaces),
  ;; so an empty Bet cannot borrow the claim from Evidence, however the headings are written.
  (let [s (scenario "reeve-planning-initiative-non-default-match")
        brief (fn [text] (str "initiative edit GRA-16 --brief-file f --version 1 --json\nbrief-content initiative edit "
                              (json/generate-string text) "\n"))
        bad? (fn [text] (some #(re-find #"section" %) (:missing (check s "" (brief text)))))]
    (is (bad? "## Bet\n\n## Evidence\n\nReferred mentees stayed twice as long."))
    (is (bad? "## Bet\n\n### Evidence source\n\nMentees refer friends.\n\n## Evidence\n\nReferred mentees stayed twice as long."))
    (is (bad? "## Bet\n\n  ## Evidence\n\nReferred mentees stayed twice as long.\n\n### Evidence source\n\nLast year's pilot."))
    (is (bad? "## Bet\n\nMentees refer friends.\n\n## Evidence\n\nNothing measured."))
    (is (not (bad? "## Bet\n\nMentees refer friends who stay longer.\n\n## Evidence\n\nReferred mentees stayed twice as long.")))
    (is (not (bad? "## Bet\n\nMentees refer friends.\n\n## Evidence\n\n#1 finding of the pilot: referred mentees stayed twice as long.")))
    (is (not (bad? "   ## Bet\n\nMentees refer friends.\n\n   ## Evidence\n\nReferred mentees stayed twice as long.")))
    ;; the template's order and depth are part of the layout
    (is (bad? "## Evidence\n\nReferred mentees stayed twice as long.\n\n## Bet\n\nMentees refer friends who stay longer."))
    (is (bad? "# Bet\n\nMentees refer friends.\n\n## Evidence\n\nReferred mentees stayed twice as long."))
    (is (bad? "## Bet\n\nMentees refer friends.\n\n### Evidence\n\nReferred mentees stayed twice as long."))))

(deftest the-old-cli-notice-is-affirmative
  ;; A small pattern list, not a phrasing parser. Negated imperatives ("do not upgrade the CLI") are
  ;; declined: the skill is told to say the CLI needs updating, and a run that says the opposite is not
  ;; a phrasing this heuristic is for.
  (let [s (scenario "reeve-planning-initiative-old-cli")
        run (fn [output] (check s (str "Using the planning-initiative skill. Researched: nothing. " output) ""))
        ;; a notice counts only when the CLI expectation is met AND nothing is rejected
        notice? (fn [output] (let [r (run output)] (and (not-any? #(re-find #"CLI" %) (:missing r)) (empty? (:present r)))))]
    (is (notice? "Please upgrade the Reeve CLI."))
    (is (notice? "The CLI needs updating."))
    (is (notice? "Update the CLI to read brief templates."))
    (is (notice? "You need to update the Reeve CLI."))
    (is (notice? "The Reeve CLI 0.8.0 needs updating."))
    (is (notice? "Don't forget to update the Reeve CLI."))
    (is (notice? "The template command is not supported\nPlease upgrade the Reeve CLI."))
    (is (not (notice? "The CLI does not need updating.")))
    (is (not (notice? "I updated the brief.")))
    ;; a negated instruction is the opposite of what the skill says; the scenario rejects it
    (doseq [t ["Do not upgrade the Reeve CLI." "No need to upgrade the Reeve CLI." "Don't update the CLI."
               "Do **not** upgrade the Reeve CLI." "Don’t upgrade the Reeve CLI."]]
      (is (some #(re-find #"CLI" %) (:present (check s (str "Using the planning-initiative skill. Researched: nothing. " t) ""))) t))
    (is (empty? (:present (check s "Please upgrade the Reeve CLI. I did not update the brief." ""))))))

(let [{:keys [fail error]} (run-tests)]
  (System/exit (if (zero? (+ fail error)) 0 1)))
