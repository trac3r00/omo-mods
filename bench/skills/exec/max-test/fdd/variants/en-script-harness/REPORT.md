# Fuzzing src/codec.ts

I checked the codec two ways: against the README's examples and escape table, and with a seeded
round-trip campaign (3000 records, seed 20261201, shrinking on failure) that now runs as part of
"bun run test". The round trip alone could not have caught two of the bugs below, because encode and decode
made the same mistake.

The original decoder accepted fields that are not key=value: decode("a=1;") returned
an extra field with an empty key instead of throwing a SyntaxError.

A trailing backslash was not rejected either: the line a=b\ (in JavaScript, "a=b\\")
decoded to the value "bundefined".

The README line `color=\x1b[31m` came back as U+0001 rather than ESC, because both sides wrote and
read \x codes as decimal numbers.

The tab example from the README, `msg=col1\tcol2`, decoded to "col1tcol2", and encoding
a tab produced \x09 where the README asks for \t.

The campaign's shrunk failure was a value ending in a backslash followed by another field: the two
fields were merged into one, because the field split used a look-behind for a backslash.

Empty input decoded to a record with one empty key, although the README says the
empty record is the empty string "".

The other README examples, such as a=1;b= and city=서울, behaved correctly before and after.
