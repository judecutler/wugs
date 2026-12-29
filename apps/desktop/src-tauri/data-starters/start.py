# %% [markdown]
# # Start here
# The tables of your wugs project, read with pandas. Run the cells from the top, then write your own.
# `README.md` says what each column holds.

# %%
import pandas as pd


def table(name, numbers=()):
    """Read one table. Words such as "NA" and "null" stay words: pandas would drop them otherwise."""
    return pd.read_csv(f"{name}.csv", keep_default_na=False, na_values={n: [""] for n in numbers}, dtype={"homograph": str})


texts = table("texts")
sentences = table("sentences", ["start_s", "end_s"])
words = table("words", ["head"])
morphs = table("morphs")
senses = table("senses")
{name: len(t) for name, t in [("texts", texts), ("sentences", sentences), ("words", words), ("morphs", morphs), ("senses", senses)]}

# %% [markdown]
# ## The commonest words
# `word_key` is the word in lower case, so *The* and *the* count together. Punctuation has the tag PUNCT.

# %%
real = words[words["upos"] != "PUNCT"]
real["word_key"].value_counts().head(20)

# %% [markdown]
# ## Each text: its length and its vocabulary
# The share of different words falls as a text gets longer, so compare it only between texts of about the same length.

# %%
by_text = real.groupby("text_id")["word_key"].agg(words="size", different="nunique").reset_index()
by_text = by_text.merge(texts[["text_id", "title"]], on="text_id")
by_text["share_different"] = by_text["different"] / by_text["words"]
by_text.sort_values("words", ascending=False)

# %% [markdown]
# ## Words in a sentence, by track

# %%
sentences[sentences["words"] > 0].groupby("track")["words"].describe()

# %% [markdown]
# ## The commonest glosses, and the shapes each one takes
# Several shapes for one gloss may be allomorphs.

# %%
glossed = morphs[morphs["gloss"] != ""]
glossed.groupby("gloss")["morpheme"].agg(times="size", shapes=lambda m: ", ".join(m.value_counts().index[:5])).sort_values("times", ascending=False).head(20)

# %% [markdown]
# ## Every sentence with a word
# Change the word and run the cell again.

# %%
look_for = real["word_key"].value_counts().index[0] if len(real) else ""
found = sentences[sentences["sentence_id"].isin(words.loc[words["word_key"] == look_for, "sentence_id"])]
found[["sentence", "translation"]].head(10)
