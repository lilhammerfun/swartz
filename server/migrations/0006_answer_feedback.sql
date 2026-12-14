-- Only the owner can rate a final answer. Null denotes an unrated or withdrawn vote.
ALTER TABLE swartz.messages ADD COLUMN helpful boolean;
