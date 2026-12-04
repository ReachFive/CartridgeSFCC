# Deploys the ReachFive cartridges to an SFCC sandbox as a new code version.
#
#   make env        once: write .env with the instance and the Account Manager API client
#   make auth       every 30 min or so: get an sfcc-ci token
#   make deploy     create a new code version on INSTANCE
#   make activate   activate it
#   make delete     delete an old code version (VERSION=...)
#   make prune      delete old code versions, asking for each one
#
# `make deploy` never changes an existing code version. On the instance, it:
#   1. copies SOURCE (the active code version by default) to a new code version,
#      with the WebDAV COPY method, so the base cartridges (app_storefront_base,
#      modules...) are kept without downloading them;
#   2. deletes CARTRIDGES from that copy;
#   3. uploads CARTRIDGES as committed on the current branch (`git archive HEAD`), so
#      checking out a branch is the only way to choose what is deployed. Uncommitted
#      changes are not deployed.
# Rolling back is `make activate VERSION=<the previous active version>`.
# `make delete` and `make prune` never delete the active version or the rollback version
# (the previous active one, which SFCC marks as `rollback`), so a rollback stays possible.
#
# Permissions the API client needs on INSTANCE, in Business Manager:
#   - WebDAV Client Permissions: `/cartridges`, read_write (deploy);
#   - Open Commerce API Settings, Data, Global: `/code_versions` get and
#     `/code_versions/*` get, patch, delete (versions, activate, delete, and finding the
#     active version).
#
# The instance and the credentials are read from .env (gitignored), which `make env`
# writes, so no hostname or secret is committed:
#   INSTANCE=<sandbox>.dx.commercecloud.salesforce.com
#   SFCC_OAUTH_CLIENT_ID=...
#   SFCC_OAUTH_CLIENT_SECRET=...

-include .env
export SFCC_OAUTH_CLIENT_ID
export SFCC_OAUTH_CLIENT_SECRET

INSTANCE     ?=
# What is deployed: the current branch, or the commit when HEAD is detached. It cannot
# be overridden: to deploy another branch, check it out.
override BRANCH := $(shell git symbolic-ref --short -q HEAD || git rev-parse --short HEAD)
CARTRIDGES   ?= int_reachfive int_reachfive_sfra
QUALIFIER    ?= $(subst /,-,$(BRANCH))
SOURCE       ?=

BUILD_DIR    := build
LAST_VERSION := $(BUILD_DIR)/last-version
SFCC_CI      := npx --yes sfcc-ci
WEBDAV       := https://$(INSTANCE)/on/demandware.servlet/webdav/Sites/Cartridges
SHELL        := /bin/bash
.DEFAULT_GOAL := help

# A new name on every deploy, so a deploy never lands on an existing version.
# `make activate` reuses the name of the last deploy.
ifeq ($(MAKECMDGOALS),activate)
VERSION      ?= $(shell cat $(LAST_VERSION) 2>/dev/null)
else ifeq ($(MAKECMDGOALS),delete)
VERSION      ?=
else
VERSION      ?= $(shell date +%Y%m%d-%H%M)_$(QUALIFIER)
endif

# Reads `sfcc-ci code:list -j` on stdin, prints the ID of the active code version, or of
# the version named by its argument if it exists.
PICK_VERSION := node -e 'let s = ""; process.stdin.on("data", d => s += d).on("end", () => { const n = process.argv[1] || ""; const v = (JSON.parse(s).data || []).find(v => n ? v.id === n : v.active); if (v) console.log(v.id); })'

# Reads `sfcc-ci code:list -j` on stdin, prints the state of the version named by its
# argument: active, rollback or inactive, and nothing if it does not exist.
VERSION_STATE := node -e 'let s = ""; process.stdin.on("data", d => s += d).on("end", () => { const v = (JSON.parse(s).data || []).find(v => v.id === process.argv[1]); if (v) console.log(v.active ? "active" : v.rollback ? "rollback" : "inactive"); })'

# Reads `sfcc-ci code:list -j` on stdin, prints the versions that can be deleted (all but
# the active and rollback ones) with no argument, or the kept ones with `kept`.
DELETABLE_VERSIONS := node -e 'let s = ""; process.stdin.on("data", d => s += d).on("end", () => { const kept = process.argv[1] === "kept"; (JSON.parse(s).data || []).filter(v => kept === !!(v.active || v.rollback)).sort((a, b) => a.id.localeCompare(b.id)).forEach(v => console.log(kept ? v.id + " (" + (v.active ? "active" : "rollback") + ")" : v.id)); })'

.PHONY: help env auth instances versions deploy activate delete prune clean check-instance

# Targets that talk to the instance depend on this one.
check-instance:
	@test -n "$(INSTANCE)" || { echo "INSTANCE is missing, run make env"; exit 1; }

help:
	@echo "Deploy the ReachFive cartridges to an SFCC sandbox as a new code version."
	@echo ""
	@echo "First time:"
	@echo "  make env                  write .env: instance and Account Manager API client"
	@echo ""
	@echo "Deploy:"
	@echo "  make auth                 get an sfcc-ci token (lasts about 30 min)"
	@echo "  make deploy               copy SOURCE to a new version, with CARTRIDGES from BRANCH"
	@echo "  make activate             activate the last deployed version (or VERSION=...)"
	@echo ""
	@echo "Other:"
	@echo "  make versions             list the code versions on INSTANCE"
	@echo "  make delete VERSION=...   delete a code version, except the active and rollback ones"
	@echo "  make prune                delete old code versions, asking for each one"
	@echo "  make instances            list the instances the client can reach"
	@echo "  make clean                remove $(BUILD_DIR)/"
	@echo ""
	@echo "Variables (make deploy SOURCE=<version> ...):"
	@echo "  INSTANCE=$(or $(INSTANCE),<not set: run make env>)"
	@echo "  BRANCH=$(BRANCH) (the current branch, check out another one to deploy it)"
	@echo "  CARTRIDGES=$(CARTRIDGES)"
	@echo "  SOURCE=$(or $(SOURCE),<the active version>)"
	@echo "  last deployed version: $(or $(shell cat $(LAST_VERSION) 2>/dev/null),<none>)"

# The .env file is read with make syntax: $ is written as $$ and # as \#.
# make cannot keep a backslash or a leading or trailing space, so those are refused.
# Pressing Enter keeps the value already in .env.
env:
	@old_instance="$(INSTANCE)"; old_id="$$SFCC_OAUTH_CLIENT_ID"; \
	old_secret=$$(grep -s '^SFCC_OAUTH_CLIENT_SECRET=' .env | cut -d= -f2-); \
	read -r -p "Instance hostname$${old_instance:+ [$$old_instance]}: " instance; \
	instance=$${instance:-$$old_instance}; \
	read -r -p "API Client ID (Account Manager)$${old_id:+ [$$old_id]}: " id; \
	id=$${id:-$$old_id}; \
	IFS= read -r -s -p "API Client password (hidden)$${old_secret:+ [Enter keeps the current one]}: " secret; echo; \
	[ -n "$$instance" ] && [ -n "$$id" ] && [ -n "$$secret$$old_secret" ] || { echo "the three values are required"; exit 1; }; \
	[[ "$$instance" =~ ^[A-Za-z0-9.-]+$$ ]] || { echo "the instance is a hostname, such as abcd-001.dx.commercecloud.salesforce.com"; exit 1; }; \
	[[ "$$id" =~ ^[A-Za-z0-9-]+$$ ]] || { echo "the client ID only contains letters, digits and dashes"; exit 1; }; \
	if [ -n "$$secret" ]; then \
		case "$$secret" in *\\*|' '*|*' ') \
			echo "the password cannot contain a backslash or start or end with a space"; exit 1;; \
		esac; \
		escaped=$$(printf '%s' "$$secret" | sed -e 's/\$$/$$$$/g' -e 's/#/\\#/g'); \
	else \
		escaped=$$old_secret; \
	fi; \
	umask 077; \
	printf 'INSTANCE=%s\nSFCC_OAUTH_CLIENT_ID=%s\nSFCC_OAUTH_CLIENT_SECRET=%s\n' "$$instance" "$$id" "$$escaped" > .env; \
	chmod 600 .env; \
	echo ".env written, next: make auth"

# The variables are read from the environment, not expanded into the recipe, so any
# character in the secret is safe.
auth:
	@test -n "$$SFCC_OAUTH_CLIENT_ID" || { echo "SFCC_OAUTH_CLIENT_ID is missing, run make env"; exit 1; }
	@test -n "$$SFCC_OAUTH_CLIENT_SECRET" || { echo "SFCC_OAUTH_CLIENT_SECRET is missing, run make env"; exit 1; }
	$(SFCC_CI) client:auth

instances:
	$(SFCC_CI) instance:list

versions: check-instance
	$(SFCC_CI) code:list -i $(INSTANCE)

deploy: check-instance
	@echo "reading the code versions of $(INSTANCE)..."; \
	versions=$$($(SFCC_CI) code:list -j -i $(INSTANCE)) || { echo "$$versions"; echo "cannot read the code versions (run make auth?)"; exit 1; }; \
	source="$(SOURCE)"; \
	[ -n "$$source" ] || source=$$(printf '%s' "$$versions" | $(PICK_VERSION)); \
	[ -n "$$source" ] || { echo "no active code version found on $(INSTANCE)"; exit 1; }; \
	[ "$$(printf '%s' "$$versions" | $(PICK_VERSION) "$$source")" = "$$source" ] || { echo "code version $$source not found on $(INSTANCE)"; exit 1; }; \
	[ -z "$$(printf '%s' "$$versions" | $(PICK_VERSION) "$(VERSION)")" ] || { echo "code version $(VERSION) already exists on $(INSTANCE)"; exit 1; }; \
	echo ""; \
	echo "Instance:    $(INSTANCE)"; \
	echo "Source:      $$source (copied, not changed)"; \
	echo "Cartridges:  $(CARTRIDGES)"; \
	echo "Branch:      $(BRANCH) ($$(git log -1 --format='%h %s' HEAD))"; \
	echo "New version: $(VERSION)"; \
	[ -z "$$(git status --porcelain -- $(addprefix cartridges/,$(CARTRIDGES)))" ] || echo "Note: uncommitted changes in the cartridges are not deployed."; \
	read -r -p "Deploy? [y/N] " answer; \
	[ "$$answer" = y ] || { echo "not deployed"; exit 1; }; \
	echo "packaging $(CARTRIDGES) from $(BRANCH)"; \
	rm -rf $(BUILD_DIR)/$(VERSION) && mkdir -p $(BUILD_DIR)/$(VERSION) && \
	git archive HEAD $(addprefix cartridges/,$(CARTRIDGES)) | tar -x --strip-components=1 -C $(BUILD_DIR)/$(VERSION) && \
	(cd $(BUILD_DIR) && rm -f $(VERSION).zip && zip -rq $(VERSION).zip $(VERSION) -x '*.DS_Store') || exit 1; \
	token=$$($(SFCC_CI) client:auth:token) || exit 1; \
	echo "copying $$source to $(VERSION) on $(INSTANCE)"; \
	status=$$(curl -sS -o /dev/null -w '%{http_code}' -X POST \
		-H "Authorization: Bearer $$token" \
		-H "Destination: /on/demandware.servlet/webdav/Sites/Cartridges/$(VERSION)" \
		--data 'method=COPY' "$(WEBDAV)/$$source"); \
	[ "$$status" = 201 ] || { echo "copy failed: HTTP $$status (WebDAV Client Permissions?)"; exit 1; }; \
	for c in $(CARTRIDGES); do \
		status=$$(curl -sS -o /dev/null -w '%{http_code}' -X DELETE \
			-H "Authorization: Bearer $$token" "$(WEBDAV)/$(VERSION)/$$c"); \
		case "$$status" in 204|404) ;; \
			*) echo "deleting $$c from $(VERSION) failed: HTTP $$status, delete $(VERSION) in Business Manager"; exit 1;; \
		esac; \
	done; \
	echo "uploading $(CARTRIDGES)"; \
	$(SFCC_CI) code:deploy $(BUILD_DIR)/$(VERSION).zip -i $(INSTANCE) \
		|| { echo "upload failed, delete $(VERSION) in Business Manager"; exit 1; }; \
	echo "$(VERSION)" > $(LAST_VERSION); \
	echo ""; \
	echo "$(VERSION) created from $$source. Next: make activate"; \
	echo "Rollback: make activate VERSION=$$source"

activate: check-instance
	@test -n "$(VERSION)" || { echo "nothing deployed yet: VERSION=... is required"; exit 1; }
	$(SFCC_CI) code:activate $(VERSION) -i $(INSTANCE)

delete: check-instance
	@test -n "$(VERSION)" || { echo "VERSION=... is required, see make versions"; exit 1; }; \
	versions=$$($(SFCC_CI) code:list -j -i $(INSTANCE)) || { echo "$$versions"; echo "cannot read the code versions (run make auth?)"; exit 1; }; \
	state=$$(printf '%s' "$$versions" | $(VERSION_STATE) "$(VERSION)"); \
	case "$$state" in \
		"") echo "code version $(VERSION) not found on $(INSTANCE)"; exit 1;; \
		active) echo "$(VERSION) is the active version, it cannot be deleted"; exit 1;; \
		rollback) echo "$(VERSION) is the rollback version (the previous active one), it cannot be deleted"; exit 1;; \
	esac; \
	read -r -p "Delete $(VERSION) from $(INSTANCE)? [y/N] " answer; \
	[ "$$answer" = y ] || { echo "not deleted"; exit 1; }; \
	$(SFCC_CI) code:delete -c $(VERSION) -i $(INSTANCE) --noprompt \
		|| { echo "delete failed: does the API client have the delete method on /code_versions/* (Open Commerce API Settings, Data, Global)?"; exit 1; }; \
	if [ "$$(cat $(LAST_VERSION) 2>/dev/null)" = "$(VERSION)" ]; then rm -f $(LAST_VERSION); fi

# Asks for each version (y to delete, Enter to keep, q to stop asking), then deletes the
# selected ones after a last confirmation.
prune: check-instance
	@versions=$$($(SFCC_CI) code:list -j -i $(INSTANCE)) || { echo "$$versions"; echo "cannot read the code versions (run make auth?)"; exit 1; }; \
	candidates=$$(printf '%s' "$$versions" | $(DELETABLE_VERSIONS)); \
	echo "Kept on $(INSTANCE):"; \
	printf '%s' "$$versions" | $(DELETABLE_VERSIONS) kept | sed 's/^/  /'; \
	[ -n "$$candidates" ] || { echo "Nothing else to delete."; exit 0; }; \
	echo "Mark the other versions: y to delete, Enter to keep, q to stop asking."; \
	selected=""; \
	for v in $$candidates; do \
		printf '  %s [y/N/q] ' "$$v"; read -r answer; \
		case "$$answer" in \
			q) break;; \
			y) selected="$$selected $$v";; \
		esac; \
	done; \
	[ -n "$$selected" ] || { echo "Nothing selected, nothing deleted."; exit 0; }; \
	echo "To delete from $(INSTANCE):"; \
	for v in $$selected; do echo "  $$v"; done; \
	printf 'Delete these versions? [y/N] '; read -r confirm; \
	[ "$$confirm" = y ] || { echo "Nothing deleted."; exit 0; }; \
	deleted=0; failed=0; \
	for v in $$selected; do \
		if $(SFCC_CI) code:delete -c "$$v" -i $(INSTANCE) --noprompt; then \
			deleted=$$((deleted + 1)); \
			if [ "$$(cat $(LAST_VERSION) 2>/dev/null)" = "$$v" ]; then rm -f $(LAST_VERSION); fi; \
		else \
			failed=$$((failed + 1)); \
		fi; \
	done; \
	echo "$$deleted deleted, $$failed failed. Code versions left:"; \
	$(SFCC_CI) code:list -i $(INSTANCE); \
	[ "$$failed" = 0 ] || { echo "does the API client have the delete method on /code_versions/* (Open Commerce API Settings, Data, Global)?"; exit 1; }

clean:
	rm -rf $(BUILD_DIR)
