# Read a local ZIP, or a matching pair of individual CSVs.
check_span <- function(summary_path, trial_path = NULL) {
  parse <- function(lines) {
    lines[1] <- sub("^\ufeff", "", lines[1])
    read.csv(text = lines, na.strings = "",
             colClasses = c(participant_id = "character", session_id = "character",
                            version = "character"))
  }
  if (is.null(trial_path)) {
    files <- unzip(summary_path, list = TRUE)$Name
    read_member <- function(suffix) {
      name <- files[endsWith(files, suffix)]
      stopifnot(length(name) == 1L)
      con <- unz(summary_path, name, open = "rb")
      on.exit(close(con))
      parse(readLines(con, encoding = "UTF-8"))
    }
    s <- read_member("_summary.csv")
    x <- read_member("_trials.csv")
  } else {
    s <- parse(readLines(summary_path, encoding = "UTF-8"))
    x <- parse(readLines(trial_path, encoding = "UTF-8"))
  }
  common <- c("participant_id", "session_id", "language", "version", "mode")
  stopifnot(all(c(common, "locations", "judgments", "partial", "absolute",
                  "timeouts", "incorrect", "errors", "accuracy") %in% names(s)),
            all(c(common, "phase", "block", "symmetric", "set", "size", "serial", "target",
                  "recalled", "outcome") %in% names(x)),
            nrow(s) == 1L, s$mode == "standard", s$version %in% c("1.1", "1.2"),
            s$language %in% c("en", "ja"), !is.na(s$participant_id),
            !is.na(s$session_id))
  for (key in common) {
    stopifnot(all(x[[key]] == s[[key]]))
  }
  d <- subset(x, phase == "test")
  stopifnot(nrow(d) == 42L, s$locations == 42, s$judgments == 42,
            setequal(d$set, 1:12), all(d$target %in% 1:16),
            all(d$recalled %in% 0:16),
            all(d$outcome %in% c("correct", "incorrect", "timeout")))
  sets <- split(d, d$set)
  stopifnot(all(sort(vapply(sets, nrow, integer(1))) == rep(2:5, each = 3)))
  for (a in sets) {
    stopifnot(all(a$size == nrow(a)), setequal(a$serial, seq_len(nrow(a))))
  }
  whole <- sum(vapply(sets, function(a) {
    if (all(a$target == a$recalled)) nrow(a) else 0L
  }, integer(1)))
  stopifnot(sum(d$target == d$recalled) == s$partial, whole == s$absolute,
            sum(d$outcome == "timeout") == s$timeouts,
            sum(d$outcome == "incorrect") == s$incorrect,
            s$errors == s$timeouts + s$incorrect,
            abs(mean(d$outcome == "correct") - s$accuracy) < 1e-10)
  stopifnot(all(d$block == (d$set - 1) %/% 4 + 1))
  for (block in 1:3) {
    part <- d[d$block == block, ]
    stopifnot(all(sort(part$size[part$serial == 1]) == 2:5))
    s[[paste0("block_", block)]] <- sum(part$target == part$recalled)
  }
  symmetric <- as.logical(d$symmetric)
  stopifnot(sum(symmetric) == 21)
  s$symmetric_accuracy <- mean(d$outcome[symmetric] == "correct")
  s$asymmetric_accuracy <- mean(d$outcome[!symmetric] == "correct")
  if (s$version == "1.2") {
    stopifnot(all(c("decision_timeouts", "choice_timeouts", "choice_limit_ms") %in% names(s)),
              all(c("timeout_stage", "choice_deadline_ms") %in% names(d)),
              all(d$deadline_ms == s$limit_ms), all(d$choice_deadline_ms == s$choice_limit_ms),
              all(is.na(d$timeout_stage) == (d$outcome != "timeout")),
              sum(d$timeout_stage == "decision", na.rm = TRUE) == s$decision_timeouts,
              sum(d$timeout_stage == "choice", na.rm = TRUE) == s$choice_timeouts,
              s$decision_timeouts + s$choice_timeouts == s$timeouts)
  }
  s
}

# Check one selected standard session per participant, all with the same protocol.
pilot_span <- function(paths) {
  if (!length(paths)) stop("No standard session ZIP files found")
  records <- lapply(paths, check_span)
  stopifnot(length(unique(vapply(records, function(x) x$version, character(1)))) == 1L)
  people <- do.call(rbind, records)
  if (anyDuplicated(people$session_id) || anyDuplicated(people$participant_id)) {
    stop("Select one session per participant before pooling")
  }
  if (length(unique(people$language)) > 1L) warning("Multiple instruction languages in this sample")
  scores <- people$partial
  # Raw Cronbach's alpha on three parallel-format block totals, each out of 14.
  alpha <- NA_real_
  if (length(scores) > 1 && var(scores) > 0) {
    blocks <- people[paste0("block_", 1:3)]
    alpha <- 3/2 * (1 - sum(vapply(blocks, var, numeric(1))) / var(scores))
  }
  list(participants = people, distribution = table(factor(scores, levels = 0:42)),
       summary = data.frame(n = length(scores), mean_partial = mean(scores),
         sd_partial = sd(scores), floor_rate = mean(scores == 0), ceiling_rate = mean(scores == 42),
         below_85_rate = mean(people$accuracy < .85), block_alpha = alpha))
}
