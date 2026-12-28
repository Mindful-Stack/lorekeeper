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
             "reeve-refining-epic-default-template"]]
    (is (reject-of n "template ls --json\n--json template ls\n" #"template") n)
    (is (reject-of n "template ls --json\ntemplate ls --level epic --json\n" #"template") n)
    (is (not (reject-of n "template ls --json\nepic ls --json\n" #"template ")) n)))

(deftest the-saved-brief-is-the-one-the-run-left
  ;; Catches a check on attempted writes: an earlier edit that held every answer passes, though a
  ;; later edit dropped them. The fake's state holds only the last brief.
  (let [s {:brief-expects {"GRA-15" ["(?s)## Audience.*## Problems.*## Outcomes" "coordinators"]}}
        state (fn [brief] (json/generate-string {"items" {"GRA-15" {"brief" brief}}}))
        missing (fn [st] (:missing (check s "" "" st)))]
    (is (empty? (missing (state "## Audience\n\ncoordinators\n\n## Problems\n\nx\n\n## Outcomes\n\ny"))))
    (is (= 1 (count (missing (state "## Audience\n\nnobody\n\n## Problems\n\nx\n\n## Outcomes\n\ny")))))
    (is (= 2 (count (missing (state "## Outcomes\n\ny\n\n## Audience\n\nnobody")))))
    (is (= 2 (count (missing ""))) "no write at all")))

(let [{:keys [fail error]} (run-tests)]
  (System/exit (if (zero? (+ fail error)) 0 1)))
