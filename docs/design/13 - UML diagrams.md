## 13. UML diagrams

The diagrams below use the names from sections 5 to 9.

### D1. Use case diagram

Actors and the use cases they can perform (UC-02 to UC-20).

Embedded content: use case diagram · 5 actors, 12 use-case groups.

![d01 - use case diagram.png](images/uml%20diagrams/d01%20-%20use%20case%20diagram.png)

Owner, Admin and Member also perform every use case of the plain User. Step-up (UC-05) is included wherever the action is sensitive.

### D2. System context and container diagram

How the browser, nginx, API, PostgreSQL, RustFS, and the operator relate.

Embedded content: system context · 7 elements, 1 direct browser path.

![d02 - system context and container diagram.png](images/uml%20diagrams/d02%20-%20system%20context%20and%20container%20diagram.png)

Only the operator, the browser, and the Compose stack appear. Uploads and downloads bypass the API through presigned URLs; the API checks results with HEAD and DELETE.

### D3. Domain class diagram

Entities of section 6 with their relationships and key attributes.

Embedded content: domain class diagram · 9 classes, 9 associations.

![d03 - domain class diagram.png](images/uml%20diagrams/d03%20-%20domain%20class%20diagram.png)

Credentials, sessions and tokens belong to a user; files and audit events belong to a workspace; membership and grants link the two. Roles are seeded rows, shown here as an attribute of Membership.

### D4. Sequence: sign in with second factor

UC-03 and UC-04 between browser, API, and database.

Embedded content: sequence diagram · 3 participants, 11 steps.

![d04 - sequence - sign in with second factor.png](images/uml%20diagrams/d04%20-%20sequence%20-%20sign%20in%20with%20second%20factor.png)

Without TOTP, step 5 creates an active session directly and the second half is skipped. With TOTP, the session stays pending until the code is accepted.

### D5. Sequence: step-up and automatic retry

UC-05 for a sensitive request.

Embedded content: sequence diagram · 3 participants, 12 steps.

![d05 - sequence - step-up and automatic retry.png](images/uml%20diagrams/d05%20-%20sequence%20-%20step-up%20and%20automatic%20retry.png)

The same pattern applies to enabling or disabling TOTP and to adding a member. If the user cancels the dialog, the original action is abandoned.

### D6. Sequence: file upload with presigned URL

UC-18 between browser, API, database, and RustFS.

Embedded content: sequence diagram · 4 participants, 11 steps.

![d06 - sequence - file upload with presigned url.png](images/uml%20diagrams/d06%20-%20sequence%20-%20file%20upload%20with%20presigned%20url.png)

If the object is missing at step 8 the API answers with an error; if it is larger than the limit, the API deletes the object and the file row before answering.

### D7. State diagram: session lifecycle

Pending, active, expired, and revoked.

Embedded content: state diagram · 4 states, 7 transitions.

![d07 - state diagram - session lifecycle.png](images/uml%20diagrams/d07%20-%20state%20diagram%20-%20session%20lifecycle.png)

Expiry is checked on every request; there is no background job that flips the state.

### D8. Activity diagram: authorization decision

The deny-by-default policy path for each request.

Embedded content: activity diagram · 3 decisions, 4 outcomes.

![d08 - activity diagram - authorization decision.png](images/uml%20diagrams/d08%20-%20activity%20diagram%20-%20authorization%20decision.png)

The resource-grant branch is used only by handlers that name a specific resource, such as file download.

### D9. Deployment diagram

Containers, networks, ports, and volumes of the Compose stack.

Embedded content: deployment diagram · 6 containers, 2 volumes.

![d09 - deployment diagram.png](images/uml%20diagrams/d09%20-%20deployment%20diagram.png)

The migration job and the permissions helper run once and exit; the API starts only after migrations complete. In production, put HTTPS in front and keep the API and Postgres ports on a private network.

### D10. Ledger class diagram

The M2 entities and how they relate.

Embedded content: class diagram · 7 classes, 8 associations.

![d10 - ledger class diagram.png](images/uml%20diagrams/d10%20-%20ledger%20class%20diagram.png)

The optional links on Transaction (payee, person) are what feed the reports by merchant and by person.

### D2. Sequence: create a transaction and edit it with a version check

What the browser, API and database do for UC-22 and UC-27.

Embedded content: sequence diagram · 3 participants, 14 steps.

![d11 - sequence - create a transaction.png](images/uml%20diagrams/d11%20-%20sequence%20-%20create%20a%20transaction.png)

The red path is a second session editing from an outdated copy. A retried create with the same key returns the first id instead of making a duplicate.


