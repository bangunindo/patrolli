// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

pub mod create_lookup_table;
pub mod delete_lookup_table;
pub mod get_lookup_table;
pub mod list_lookup_tables;
mod types;
pub mod update_lookup_table;
mod validation;

pub use create_lookup_table::create_lookup_table;
pub use delete_lookup_table::delete_lookup_table;
pub use get_lookup_table::get_lookup_table;
pub use list_lookup_tables::list_lookup_tables;
pub use update_lookup_table::update_lookup_table;

use utoipa::OpenApi;

#[derive(OpenApi)]
#[openapi(
    paths(
        list_lookup_tables::list_lookup_tables,
        get_lookup_table::get_lookup_table,
        create_lookup_table::create_lookup_table,
        update_lookup_table::update_lookup_table,
        delete_lookup_table::delete_lookup_table
    ),
    components(schemas(
        types::LookupTableRequest,
        types::LookupTableResponse,
        list_lookup_tables::ListLookupTablesResponse
    ))
)]
pub struct LookupTablesHandler;
