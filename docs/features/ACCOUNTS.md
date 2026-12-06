# Account Management

## Overview

Vesta Launcher supports multiple account types to provide different user experiences and authentication methods. Accounts handle authentication, theming preferences, and feature access control.

## Account Types

### Microsoft Accounts

- **Type**: `"Microsoft"`
- **Authentication**: OAuth 2.0 via Microsoft identity platform
- **Features**: Full access to all launcher features including resource installation, instance management, and persistent data
- **Token Management**: Stores access and refresh tokens with expiration handling
- **Persistence**: All changes and preferences are saved

### Guest Accounts

- **Type**: `"Guest"`
- **Authentication**: No authentication required
- **Features**: Limited access for browsing and exploration
- **Restrictions**: Cannot install resources, cannot create persistent instances, changes not saved
- **Data Isolation**: Temporary session with no data persistence

## Token Expiration and Management

### Microsoft account tokens

Launcher authentication persists the Minecraft access token and Microsoft
refresh token as an authenticated-encrypted bundle in `vesta.db`. The profile
key lives in Windows Credential Manager, macOS Keychain, or Linux Secret Service.
Account metadata stays readable independently so existing accounts can launch
offline when the credential store is inaccessible. A profile copied to a
different installation may need a fresh Microsoft sign-in.

Vesta refreshes the Minecraft access token near expiry. A rotated Microsoft
refresh token is saved immediately so a later Minecraft service failure can be
retried. Both tokens and the Minecraft expiry are saved together after a
successful exchange. Signing in for this session keeps tokens in memory until
Vesta exits. Unlock the system credential store and sign in to restore persistent
access.

On upgrade, Vesta moves legacy credentials into the encrypted bundle and clears
the previous columns in the same transaction. A locked credential store defers
that part of the upgrade until it can be opened. Migration backups exclude
legacy token values, and Vesta scrubs existing managed backups and compacts the
database and WAL. Copies saved outside the launcher may still contain legacy
credentials.

## Guest Mode Implementation

### Restrictions

Guest accounts have several limitations enforced at the backend:

- **Resource Installation**: Blocked in `install_resource` command
- **Instance Visibility**: `list_instances` hides real instances for guests
- **Persistence**: Changes are temporary and not saved

### UI Handling

- Guest mode shows warning notifications for restricted actions
- Instance list shows only guest-created instances
- Login prompts appear for premium features

## Authentication Flows

### Microsoft Login

1. User clicks login button
2. OAuth 2.0 flow with Microsoft identity platform
3. Authorization code exchange for tokens
4. Account creation/update in database
5. Theme preferences sync from account

### Guest Mode

1. User selects "Continue as Guest" during setup
2. Temporary account created with `ACCOUNT_TYPE_GUEST`
3. Limited UI state (no real instances shown)
4. No token storage required

## Account Switching

- Only one active account at a time (`is_active` flag)
- Switching accounts updates UI state and preferences
- Guest mode can be exited by logging in with Microsoft account

This account system provides secure authentication while offering flexible access options for different user needs.