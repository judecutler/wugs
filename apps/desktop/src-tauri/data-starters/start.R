# Start here: the tables of your wugs project, read with base R (no packages needed).
# Set the working folder to this one first (RStudio: Session, Set Working Directory, To Source File Location).
# README.md says what each column holds.

# Words such as "NA" stay words: R would read them as missing otherwise.
read_table <- function(name, numbers = character()) {
  t <- read.csv(paste0(name, ".csv"), encoding = "UTF-8", colClasses = "character", na.strings = character(), check.names = FALSE)
  for (n in numbers) t[[n]] <- as.numeric(t[[n]])
  t
}

texts <- read_table("texts", c("sentences", "words"))
sentences <- read_table("sentences", c("number", "start_s", "end_s", "words"))
words <- read_table("words", c("position", "head"))
morphs <- read_table("morphs", c("position", "place"))
senses <- read_table("senses")

# The commonest words. word_key is the word in lower case; punctuation has the tag PUNCT.
real <- words[words$upos != "PUNCT", ]
counts <- sort(table(real$word_key), decreasing = TRUE)
print(head(counts, 20))

# Each text: its length and its vocabulary. The share of different words falls as a text gets
# longer, so compare it only between texts of about the same length.
if (nrow(real) > 0) {
  by_text <- data.frame(
    words = c(table(real$text_id)),
    different = c(tapply(real$word_key, real$text_id, function(w) length(unique(w))))
  )
  by_text$title <- texts$title[match(rownames(by_text), texts$text_id)]
  by_text$share_different <- by_text$different / by_text$words
  rownames(by_text) <- NULL
  print(by_text[order(-by_text$words), ])
}

# Words in a sentence, by track.
spoken <- sentences[sentences$words > 0, ]
print(tapply(spoken$words, spoken$track, summary))

# The commonest glosses. Several shapes for one gloss may be allomorphs.
glossed <- morphs[morphs$gloss != "", ]
print(head(sort(table(glossed$gloss), decreasing = TRUE), 20))
if (nrow(glossed) > 0) print(head(tapply(glossed$morpheme, glossed$gloss, function(m) paste(unique(m), collapse = ", ")), 20))

# Every sentence with a word: change the word and run these lines again.
look_for <- if (length(counts) > 0) names(counts)[1] else ""
found <- sentences[sentences$sentence_id %in% words$sentence_id[words$word_key == look_for], ]
print(head(found[, c("sentence", "translation")], 10))
