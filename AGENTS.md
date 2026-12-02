# Implementation rules

- Exchange connection creation must validate the caller's session and explicitly assign its user ID to both connection and credential rows; service-role inserts do not inherit `auth.uid()`.
- Keep variable-assets request support inside its own function directory so deployment and focused unit tests use the same logic.