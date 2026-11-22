//! Host management (`/v1/host/manage`): who can do what on the whole Host, their role on
//! each server, and the role presets new servers start with. Only these DTOs cross IPC.
use crate::{
    host::HostSession,
    management::{RoleCapability, RoleCapabilityInfo, RoleSummary},
    model::from_wire,
    Error, ErrorCode, Result,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

macro_rules! dto {
    ($name:ident { $($field:ident: $ty:ty),* $(,)? }) => {
        #[derive(Clone, Debug, Serialize, Deserialize)]
        #[serde(rename_all = "camelCase")]
        pub struct $name { $(pub $field: $ty),* }
    };
}
// `role` is `primary_owner` or `owner` for Host owners and null for everyone else.
// `capabilities` are the explicitly stored Host grants, not what owners get by default.
dto!(HostPerson { account_id: String, name: Option<String>, role: Option<String>, capabilities: Vec<String> });
dto!(HostPeople { version: String, people: Vec<HostPerson> });
dto!(HostPersonOutcome {
    version: String,
    person: HostPerson
});
// `inherited` marks an owner's automatic Owner membership, which can't be changed here.
dto!(HostMembership { server_id: String, name: String, role_id: Option<String>, inherited: bool });
dto!(HostMemberships { version: String, memberships: Vec<HostMembership> });
dto!(HostMembershipOutcome { version: String, server_id: String, role_id: Option<String> });
// `applicable` is false while the rank or abilities only fit a reserved role.
dto!(RolePreset { id: String, name: String, rank: i32, capabilities: Vec<RoleCapability>,
    default_for_new_servers: bool, applicable: bool });
dto!(RolePresets { version: String, presets: Vec<RolePreset> });
dto!(RolePresetOutcome {
    version: String,
    preset: RolePreset
});
dto!(RolePresetDeleted {
    version: String,
    id: String
});
dto!(RolePresetApplied {
    version: String,
    role: RoleSummary
});
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RolePresetPatch {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rank: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capabilities: Option<Vec<RoleCapability>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_for_new_servers: Option<bool>,
}
impl RolePresetPatch {
    pub fn is_empty(&self) -> bool {
        self.name.is_none()
            && self.rank.is_none()
            && self.capabilities.is_none()
            && self.default_for_new_servers.is_none()
    }
}

/// An id that is safe as one path segment.
fn segment(text: &str) -> Result<&str> {
    if text.is_empty()
        || text.len() > 256
        || !text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    {
        return Err(Error::new(ErrorCode::InvalidInput));
    }
    Ok(text)
}
/// The management envelope wraps every successful reply in `data`.
fn data<T: serde::de::DeserializeOwned>(mut value: Value) -> Result<T> {
    let inner = value
        .get_mut("data")
        .map(Value::take)
        .ok_or_else(|| Error::new(ErrorCode::Unsupported))?;
    from_wire(inner)
}
fn version(expected: &str) -> Result<&str> {
    if expected.is_empty() || expected.len() > 32 || !expected.bytes().all(|b| b.is_ascii_digit()) {
        return Err(Error::new(ErrorCode::InvalidInput));
    }
    Ok(expected)
}

impl HostSession {
    async fn manage(
        &self,
        method: &str,
        route: &str,
        body: Option<Value>,
        key: Option<&str>,
    ) -> Result<Value> {
        self.call(method, &format!("/v1/host/manage/{route}"), body, None, key)
            .await
    }
    /// The full ability catalog. The Host page shows `layer:"host"`, a server page `server`.
    pub async fn host_capability_catalog(&self) -> Result<Vec<RoleCapabilityInfo>> {
        let value: Value = data(self.manage("GET", "capabilities", None, None).await?)?;
        from_wire(value["capabilities"].clone())
    }
    pub async fn host_people(&self) -> Result<HostPeople> {
        data(self.manage("GET", "people", None, None).await?)
    }
    /// Replaces every explicit Host grant the person has. An empty list clears them.
    pub async fn host_person_capabilities(
        &self,
        account: &str,
        capabilities: Vec<String>,
        expected: &str,
        key: &str,
    ) -> Result<HostPersonOutcome> {
        data(
            self.manage(
                "PUT",
                &format!("people/{}/capabilities", segment(account)?),
                Some(json!({"expected_version":version(expected)?,"capabilities":capabilities})),
                Some(key),
            )
            .await?,
        )
    }
    pub async fn host_person_memberships(&self, account: &str) -> Result<HostMemberships> {
        data(
            self.manage(
                "GET",
                &format!("people/{}/memberships", segment(account)?),
                None,
                None,
            )
            .await?,
        )
    }
    /// Sets the person's role on one server, or clears it with `None`.
    pub async fn host_person_membership(
        &self,
        account: &str,
        server: &str,
        role: Option<&str>,
        expected: &str,
        key: &str,
    ) -> Result<HostMembershipOutcome> {
        let role = role.map(segment).transpose()?;
        data(
            self.manage(
                "PUT",
                &format!(
                    "people/{}/memberships/{}",
                    segment(account)?,
                    segment(server)?
                ),
                Some(json!({"expected_version":version(expected)?,"role_id":role})),
                Some(key),
            )
            .await?,
        )
    }
    pub async fn role_presets(&self) -> Result<RolePresets> {
        data(self.manage("GET", "role-presets", None, None).await?)
    }
    /// Saves a copy of one server role as a preset.
    pub async fn role_preset_create(
        &self,
        server: &str,
        role: &str,
        default_for_new_servers: Option<bool>,
        expected: &str,
        key: &str,
    ) -> Result<RolePresetOutcome> {
        let mut body = json!({"expected_version":version(expected)?,"server_id":segment(server)?,"role_id":segment(role)?});
        if let Some(flag) = default_for_new_servers {
            body["default_for_new_servers"] = json!(flag);
        }
        data(
            self.manage("POST", "role-presets", Some(body), Some(key))
                .await?,
        )
    }
    pub async fn role_preset_update(
        &self,
        id: &str,
        patch: RolePresetPatch,
        expected: &str,
        key: &str,
    ) -> Result<RolePresetOutcome> {
        if patch.is_empty() {
            return Err(Error::new(ErrorCode::InvalidInput));
        }
        let mut body = json!({"expected_version":version(expected)?});
        if let Some(name) = patch.name {
            body["name"] = json!(name);
        }
        if let Some(rank) = patch.rank {
            body["rank"] = json!(rank);
        }
        if let Some(capabilities) = patch.capabilities {
            body["capabilities"] = json!(capabilities);
        }
        if let Some(flag) = patch.default_for_new_servers {
            body["default_for_new_servers"] = json!(flag);
        }
        data(
            self.manage(
                "PATCH",
                &format!("role-presets/{}", segment(id)?),
                Some(body),
                Some(key),
            )
            .await?,
        )
    }
    /// Existing copies stay on their servers.
    pub async fn role_preset_delete(
        &self,
        id: &str,
        expected: &str,
        key: &str,
    ) -> Result<RolePresetDeleted> {
        data(
            self.manage(
                "DELETE",
                &format!("role-presets/{}", segment(id)?),
                Some(json!({"expected_version":version(expected)?})),
                Some(key),
            )
            .await?,
        )
    }
    /// Creates the preset as a custom role on the server, or updates the copy already there.
    pub async fn role_preset_apply(
        &self,
        id: &str,
        server: &str,
        expected: &str,
        key: &str,
    ) -> Result<RolePresetApplied> {
        data(
            self.manage(
                "POST",
                &format!("role-presets/{}/apply", segment(id)?),
                Some(json!({"expected_version":version(expected)?,"server_id":segment(server)?})),
                Some(key),
            )
            .await?,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rows_map_snake_case_and_drop_unknown_fields() {
        let person: HostPerson = from_wire(json!({"account_id":"a-1","name":null,"role":"owner","capabilities":["host.view"],"extra":1})).unwrap();
        assert_eq!(
            (person.account_id.as_str(), person.role.as_deref()),
            ("a-1", Some("owner"))
        );
        let wire = serde_json::to_value(&person).unwrap();
        assert_eq!(wire["accountId"], "a-1");
        assert!(wire.get("extra").is_none());
        let preset: RolePreset = from_wire(json!({"id":"p","name":"Helpers","rank":30,"capabilities":[],"default_for_new_servers":true,"applicable":false})).unwrap();
        assert!(preset.default_for_new_servers && !preset.applicable);
        assert!(segment("../x").is_err() && segment("").is_err());
        assert!(version("12").is_ok() && version("v1").is_err());
        assert!(RolePresetPatch::default().is_empty());
        assert!(serde_json::from_str::<RolePresetPatch>(r#"{"future":1}"#).is_err());
    }
}
