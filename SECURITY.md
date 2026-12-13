# Security

Please report a vulnerability privately: open the repository's **Security** tab and choose
"Report a vulnerability" (GitHub's private advisories). Do not open a public issue for it.

Say what is affected (the publisher, the Godot client or the editor), how to reproduce it and
what it lets someone do. We answer as soon as we can and credit the reporter in the fix unless
asked not to.

What counts most here:

- a pack accepted by the client without a valid signature or with a file that does not match
  its hash;
- an API call of the editor answered without a valid Access token, or reaching a game the
  person's entry does not allow;
- an upload that puts active content (a script) into a game's files or onto the editor's page.
