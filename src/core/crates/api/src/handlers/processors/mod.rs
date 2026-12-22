// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

pub mod list_processors;
pub mod update_processor;

pub use list_processors::{ProcessorOrderBy, list_processors};
pub use update_processor::update_processor;

use patrolli::config::processor::{Config, FilterValue, ProcessorKind};
use utoipa::OpenApi;

#[derive(OpenApi)]
#[openapi(
    paths(list_processors::list_processors, update_processor::update_processor,),
    components(schemas(ProcessorOrderBy, Config, FilterValue, ProcessorKind))
)]
pub struct ProcessorsHandler;
