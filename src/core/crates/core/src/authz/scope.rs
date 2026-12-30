// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::Error;

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LevelDefinition {
    pub level_id: Uuid,
    pub sort_order: i32,
}

/// A single cluster's level ordering. Levels impose no minimum permission bundle.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AdministrationLevels {
    positions: BTreeMap<Uuid, i32>,
}

impl AdministrationLevels {
    pub fn new(definitions: impl IntoIterator<Item = LevelDefinition>) -> Result<Self, Error> {
        let mut positions = BTreeMap::new();
        let mut orders = BTreeSet::new();
        for level in definitions {
            if level.sort_order < 0
                || !orders.insert(level.sort_order)
                || positions.insert(level.level_id, level.sort_order).is_some()
            {
                return Err(Error::InvalidLevels);
            }
        }
        if positions.is_empty() {
            return Err(Error::InvalidLevels);
        }
        Ok(Self { positions })
    }

    pub(super) fn positions(&self) -> impl Iterator<Item = i32> + '_ {
        self.positions.values().copied()
    }

    pub(super) fn position(&self, level_id: Uuid) -> Result<i32, Error> {
        self.positions
            .get(&level_id)
            .copied()
            .ok_or(Error::MissingLevel(level_id))
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, utoipa::ToSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Scope {
    All,
    #[serde(rename = "self")]
    SelfOnly,
    BelowActor,
    AtOrBelowActor,
    RoleAssignment {
        target: LevelScope,
        destination: LevelScope,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, utoipa::ToSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum LevelScope {
    All,
    BelowActor,
    AtOrBelowActor,
}

impl<'de> Deserialize<'de> for Scope {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        // Empty struct variants reject stray fields; serde's unit variants do not.
        #[derive(Deserialize)]
        #[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
        enum Input {
            All {},
            #[serde(rename = "self")]
            SelfOnly {},
            BelowActor {},
            AtOrBelowActor {},
            RoleAssignment {
                target: LevelScope,
                destination: LevelScope,
            },
        }
        Ok(match Input::deserialize(deserializer)? {
            Input::All {} => Self::All,
            Input::SelfOnly {} => Self::SelfOnly,
            Input::BelowActor {} => Self::BelowActor,
            Input::AtOrBelowActor {} => Self::AtOrBelowActor,
            Input::RoleAssignment {
                target,
                destination,
            } => Self::RoleAssignment {
                target,
                destination,
            },
        })
    }
}

impl<'de> Deserialize<'de> for LevelScope {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        match Scope::deserialize(deserializer)? {
            Scope::All => Ok(Self::All),
            Scope::BelowActor => Ok(Self::BelowActor),
            Scope::AtOrBelowActor => Ok(Self::AtOrBelowActor),
            _ => Err(serde::de::Error::custom("expected a relative level scope")),
        }
    }
}

/// An exclusive upper bound on nonnegative integer level positions.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Bound {
    All,
    Below(i64),
}

impl Bound {
    fn resolve(scope: LevelScope, actor_position: i32) -> Self {
        match scope {
            LevelScope::All => Self::All,
            LevelScope::BelowActor => Self::Below(actor_position.into()),
            LevelScope::AtOrBelowActor => match actor_position {
                i32::MAX => Self::All,
                position => Self::Below(i64::from(position) + 1),
            },
        }
    }

    pub(super) fn matches(self, position: i32) -> bool {
        match self {
            Self::All => true,
            Self::Below(limit) => i64::from(position) < limit,
        }
    }

    fn contains(self, other: Self) -> bool {
        match (self, other) {
            (Self::All, _) => true,
            (_, Self::All) => false,
            (Self::Below(held), Self::Below(requested)) => requested <= held,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum ResolvedScope {
    All,
    SelfOnly,
    Level(Bound),
    Assignment { target: Bound, destination: Bound },
}

impl ResolvedScope {
    /// Resolve against this role's level, including proposed destination roles.
    /// Comparing tag names alone would miss wider authority at a higher level.
    pub(super) fn resolve(scope: &Scope, actor_position: i32) -> Self {
        match scope {
            Scope::All => Self::All,
            Scope::SelfOnly => Self::SelfOnly,
            Scope::BelowActor => {
                Self::Level(Bound::resolve(LevelScope::BelowActor, actor_position))
            }
            Scope::AtOrBelowActor => {
                match Bound::resolve(LevelScope::AtOrBelowActor, actor_position) {
                    Bound::All => Self::All,
                    bound => Self::Level(bound),
                }
            }
            Scope::RoleAssignment {
                target,
                destination,
            } => {
                let target = Bound::resolve(*target, actor_position);
                let destination = Bound::resolve(*destination, actor_position);
                if target == Bound::All && destination == Bound::All {
                    Self::All
                } else {
                    Self::Assignment {
                        target,
                        destination,
                    }
                }
            }
        }
    }

    pub(super) fn matches_level(self, position: i32) -> bool {
        match self {
            Self::All => true,
            Self::Level(bound) => bound.matches(position),
            _ => false,
        }
    }

    pub(super) fn contains(self, other: Self) -> bool {
        match (self, other) {
            (Self::All, _) => true,
            (Self::SelfOnly, Self::SelfOnly) => true,
            (Self::Level(held), Self::Level(requested)) => held.contains(requested),
            (
                Self::Assignment {
                    target: held_target,
                    destination: held_destination,
                },
                Self::Assignment {
                    target,
                    destination,
                },
            ) => held_target.contains(target) && held_destination.contains(destination),
            _ => false,
        }
    }
}
